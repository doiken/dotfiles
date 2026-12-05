import { expect, test } from 'claude-code/testing'
import type { RenderElement } from 'claude-code'

import { at, copyLabelPath, endLabel, headOf, locate, replaceAt, textOf, topLabel, unitsOf } from '../hooks/blocks'

const REPLY = [
  '## 2. Method',
  'Run the **build** first:',
  '',
  '```sh',
  'npm run build',
  'npm test',
  '```',
  '',
  'Then the config, which is longer than the fold:',
  '',
  '```ts',
  ...Array.from({ length: 30 }, (_, i) => `export const v${i} = ${i}`),
  '```',
  '',
  '- a list item with a fence inside',
  '  ```',
  '  nested',
  '  ```',
  '',
  '```mermaid',
  'graph TD; A-->B',
  '```',
  'Last words.',
].join('\n')

const text = (s: string, props: Record<string, unknown> = {}): RenderElement =>
  ({ type: 'Text', props, children: [s] }) as unknown as RenderElement
const box = (children: RenderElement[], props: Record<string, unknown> = {}): RenderElement =>
  ({ type: 'Box', props, children }) as unknown as RenderElement
const row = (children: RenderElement[], props: Record<string, unknown> = {}): RenderElement =>
  box(children, { ...props, flexDirection: 'row' })

// A tree in the shape of a themed renderer's: each block framed its own way,
// code rows split into colored tokens, a gutter on the long one, the long
// one folded, the diagram drawn as box art without its source
const DRAWN = box([
  box([text('2. METHOD', { bold: true })], { key: 'b0' }),
  box([text('Run the '), text('build', { bold: true }), text(' first:')], { key: 'b1' }),
  box(
    [
      row([text('sh', { dimColor: true }), text('⧉', { dimColor: true })]),
      ({ type: 'Text', props: {}, children: [text('npm'), text(' run build')] }) as unknown as RenderElement,
      text('npm test'),
    ],
    { key: 'b2', borderStyle: 'round' },
  ),
  box([text('Then the config, which is longer than the fold:')], { key: 'b3' }),
  box(
    [
      text('ts', { dimColor: true }),
      ...Array.from({ length: 12 }, (_, i) => row([text(`${String(i + 1).padStart(2)}  `, { dimColor: true }), text(`export const v${i} = ${i}`)])),
      ({ type: 'Button', props: { key: 'fold4', label: '+18 more lines' } }) as unknown as RenderElement,
    ],
    { key: 'b4' },
  ),
  box([text('• a list item with a fence inside'), box([text('nested')], { paddingLeft: 2 })], { key: 'b5' }),
  box([text('┌───┐'), text('│ A │'), text('└─┬─┘')], { key: 'b6' }),
  box([text('Last words.')], { key: 'b7' }),
], { flexDirection: 'column' })

test('unitsOf keeps the closed fences at column 0, with their neighbours', () => {
  const units = unitsOf(REPLY)
  expect(units.map(u => `${u.kind}:${u.lang}`)).toEqual(['code:sh', 'code:ts', 'list:', 'code:mermaid'])
  expect(units[0]!.lines).toEqual(['npm run build', 'npm test'])
  expect(units[0]!.raw).toBe('```sh\nnpm run build\nnpm test\n```')
  expect(units[0]!.before).toEqual(['Run the **build** first:', '## 2. Method'])
  // Neighbours skip fence markers and go on into the next block's own lines
  expect(units[0]!.after).toEqual(['Then the config, which is longer than the fold:', 'export const v0 = 0', 'export const v1 = 1'])
  // The list holds its nested fence; the fence is no unit of its own, and
  // its markers drop out of the shown lines (locate skips what is left empty)
  expect(units[2]!.lines).toEqual(['a list item with a fence inside', '  ', '  nested', '  '])
  expect(units[3]!.after).toEqual(['Last words.'])
  // A fence still open while the reply streams is not a block yet
  expect(unitsOf('```ts\nlet a = 1\n').length).toBe(0)
})

test('locate finds each drawn block by its text, and skips what is not drawn', () => {
  const found = locate(DRAWN, unitsOf(REPLY))
  expect(found.map(f => `${f.unit.kind}:${f.unit.lang}`)).toEqual(['code:sh', 'code:ts', 'list:'])
  expect(found[0]!.path).toEqual([2])
  expect(found[1]!.path).toEqual([4])
  expect(found[2]!.path).toEqual([5])
})

test('replaceAt wraps the node at a path and leaves the rest', () => {
  const wrapped = replaceAt(DRAWN, [2], node => box([node as RenderElement], { key: 'wrap' }))
  const target = at(wrapped, [2]) as { props?: { key?: string } }
  expect(target.props?.key).toBe('wrap')
  expect(textOf(at(wrapped, [2, 0]))).toContain('npm test')
  expect(textOf(at(wrapped, [3]))).toContain('Then the config')
  expect(textOf(at(DRAWN, [2]))).not.toContain('wrap')
})

test('a one-line fence needs a row that is that line, not a paragraph quoting it', () => {
  const reply = 'Run this:\n\n```\nls -la\n```\n\nThe command ls -la lists hidden files too.'
  const drawn = box([
    box([text('Run this:')]),
    box([text('ls -la')], { borderStyle: 'round' }),
    box([text('The command ls -la lists hidden files too.')]),
  ])
  expect(locate(drawn, unitsOf(reply)).map(f => f.path)).toEqual([[1]])
})

const SECTIONS = [
  '2-1. 案 A（推奨・最小変更）',
  '',
  '- ダイエットページを「振り返り」にリネーム',
  '  - DB・同期ブロック・URL はそのまま残る',
  '- 「食事」ページを新設し、理論・単位/定番・脂質異常症を移動',
  '',
  '2-2. 案 B（新設）',
  '',
  '1. 「振り返り」ページを新設し DB を移動',
  '2. 名前の違和感は小さい',
  '',
  '| 列 | 意味 |',
  '| --- | --- |',
  '| 変えた 1 つ | 次の 2 週間で変える項目 |',
  '| 体調 | 倦怠感・睡眠 |',
  '',
  '> 引用の **一行目** です',
  '> 二行目も続きます',
  '',
  'おわり',
].join('\n')

// Under a dim copy-button style: a list or table sits under a right-aligned
// copy label in a content-sized column; a quote has the label beside it;
// a table's row is a row Box of cell columns
const copyRow = () => row([text('⧉ copy', { dimColor: true })], { justifyContent: 'flex-end' })
const SECTIONS_DRAWN = box([
  box([text('2-1. 案 A（推奨・最小変更）', { bold: true })]),
  box([copyRow(), box([text('• ダイエットページを「振り返り」にリネーム'), text('  ◦ DB・同期ブロック・URL はそのまま残る'), text('• 「食事」ページを新設し、理論・単位/定番・脂質異常症を移動')])], { alignSelf: 'flex-start' }),
  box([text('2-2. 案 B（新設）', { bold: true })]),
  box([copyRow(), box([text('1. 「振り返り」ページを新設し DB を移動'), text('2. 名前の違和感は小さい')])], { alignSelf: 'flex-start' }),
  box([
    copyRow(),
    box([
      row([box([text('列', { bold: true })]), text('│'), box([text('意味', { bold: true })])]),
      text('─────────────'),
      row([box([text('変えた 1 つ')]), text('│'), box([text('次の 2 週間で'), text('変える項目')])]),
      row([box([text('体調')]), text('│'), box([text('倦怠感・睡眠')])]),
    ]),
  ], { alignSelf: 'flex-start' }),
  row([box([row([text('▌ 引用の '), text('一行目', { bold: true }), text(' です')]), text('▌ 二行目も続きます')]), text('⧉ copy', { dimColor: true })]),
  box([text('おわり')]),
], { flexDirection: 'column' })

test('unitsOf splits lists, tables and quotes, with markup dropped from the shown lines', () => {
  const units = unitsOf(SECTIONS)
  expect(units.map(u => u.kind)).toEqual(['list', 'list', 'table', 'quote'])
  expect(units[0]!.n).toBe(0)
  expect(units[1]!.n).toBe(1)
  expect(units[0]!.lines[0]).toBe('ダイエットページを「振り返り」にリネーム')
  expect(units[0]!.lines[1]).toBe('DB・同期ブロック・URL はそのまま残る')
  expect(units[1]!.lines).toEqual(['「振り返り」ページを新設し DB を移動', '名前の違和感は小さい'])
  expect(units[2]!.lines).toEqual(['| 列 | 意味 |', '| 変えた 1 つ | 次の 2 週間で変える項目 |', '| 体調 | 倦怠感・睡眠 |'])
  expect(units[2]!.raw.split('\n').length).toBe(4)
  expect(units[3]!.lines).toEqual(['引用の 一行目 です', '二行目も続きます'])
  expect(units[3]!.raw).toBe('> 引用の **一行目** です\n> 二行目も続きます')
})

test('locate finds lists, a table and a quote laid out as one row with its copy label', () => {
  const found = locate(SECTIONS_DRAWN, unitsOf(SECTIONS))
  expect(found.map(f => f.unit.kind)).toEqual(['list', 'list', 'table', 'quote'])
  // The wrap is the column that holds the copy label and the block, not the row
  expect(found.map(f => f.path)).toEqual([[1], [3], [4], [5]])
})

test('topLabel reads the copy label above a list or a table, or the first line without one', () => {
  expect(topLabel(at(SECTIONS_DRAWN, [1]))).toBe('⧉ copy')
  expect(topLabel(at(SECTIONS_DRAWN, [4]))).toBe('⧉ copy')
  // No label row: the first line of the block itself
  expect(topLabel(box([text('• only item')]))).toBe('• only item')
  expect(topLabel(text('bare'))).toBeUndefined()
  // A quote's label ends its row; a column has none
  expect(endLabel(at(SECTIONS_DRAWN, [5]))).toBe('⧉ copy')
  expect(endLabel(at(SECTIONS_DRAWN, [1]))).toBeUndefined()
})

test('copyLabelPath finds the copy glyph in a block, as a Text or a Button label', () => {
  // The list's label sits in its top row; the code block in DRAWN shows a bare ⧉
  expect(copyLabelPath(SECTIONS_DRAWN, [1])).toEqual([1, 0, 0])
  expect(copyLabelPath(SECTIONS_DRAWN, [5])).toEqual([5, 1])
  expect(copyLabelPath(DRAWN, [2])).toEqual([2, 0, 1])
  // No label under a plain paragraph
  expect(copyLabelPath(SECTIONS_DRAWN, [0])).toBeUndefined()
  // A plain Button carries its label in a prop
  const button = ({ type: 'Button', props: { key: 'copy1', label: '⧉ copy', plain: true } }) as unknown as RenderElement
  const withButton = box([box([box([button], { justifyContent: 'flex-end' }), text('• item')], { alignSelf: 'flex-start' })])
  expect(copyLabelPath(withButton, [0])).toEqual([0, 0, 0])
  expect(topLabel(at(withButton, [0]))).toBe('⧉ copy')
})

test('headOf is the reply opening with markup dropped', () => {
  expect(headOf(REPLY)).toBe('2. Method')
  expect(headOf('\n```sh\nls\n```\nAfter.')).toBe('ls')
  expect(headOf('- **first** [item](https://x)\n- second')).toBe('- first item')
  expect(headOf('| a | b |\n| --- | --- |\n| 1 | 2 |')).toBe('| a | b |')
  expect(headOf('\n\n')).toBe('')
})

test('a reply framed in a row Box is not read as one row', () => {
  // A renderer's frame: a label, then a row Box holding the body column
  const framed = box([
    text('Claude', { bold: true }),
    row([box([
      box([text('Run the build:')]),
      box([row([text('sh', { dimColor: true })]), text('npm run build'), text('npm test')], { borderStyle: 'round', alignSelf: 'flex-start' }),
      box([text('Then stop.')]),
    ], { flexDirection: 'column' }), box([], { width: 2 })]),
  ], { flexDirection: 'column' })
  const found = locate(framed, unitsOf('Run the build:\n\n```sh\nnpm run build\nnpm test\n```\n\nThen stop.'))
  expect(found.map(f => f.path)).toEqual([[1, 0, 1]])
})
