import { expect, test } from 'claude-code/testing'
import type { RenderElement } from 'claude-code'

import { at, fencesOf, locate, replaceAt, textOf } from '../hooks/blocks'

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

// A tree in the shape of a themed renderer's: each block framed its own way,
// code rows split into colored tokens, a gutter on the long one, the long
// one folded, the diagram drawn as box art without its source
const DRAWN = box([
  box([text('2. METHOD', { bold: true })], { key: 'b0' }),
  box([text('Run the '), text('build', { bold: true }), text(' first:')], { key: 'b1' }),
  box(
    [
      box([text('sh', { dimColor: true }), text('⧉', { dimColor: true })], { flexDirection: 'row' }),
      ({ type: 'Text', props: {}, children: [text('npm'), text(' run build')] }) as unknown as RenderElement,
      text('npm test'),
    ],
    { key: 'b2', borderStyle: 'round' },
  ),
  box([text('Then the config, which is longer than the fold:')], { key: 'b3' }),
  box(
    [
      text('ts', { dimColor: true }),
      ...Array.from({ length: 12 }, (_, i) => box([text(`${String(i + 1).padStart(2)}  `, { dimColor: true }), text(`export const v${i} = ${i}`)], { flexDirection: 'row' })),
      ({ type: 'Button', props: { key: 'fold4', label: '+18 more lines' } }) as unknown as RenderElement,
    ],
    { key: 'b4' },
  ),
  box([text('• a list item with a fence inside'), box([text('nested')], { paddingLeft: 2 })], { key: 'b5' }),
  box([text('┌───┐'), text('│ A │'), text('└─┬─┘')], { key: 'b6' }),
  box([text('Last words.')], { key: 'b7' }),
], { flexDirection: 'column' })

test('fencesOf keeps the closed fences at the margin, with their neighbours', () => {
  const fences = fencesOf(REPLY)
  expect(fences.map(f => f.lang)).toEqual(['sh', 'ts', 'mermaid'])
  expect(fences[0]!.code).toEqual(['npm run build', 'npm test'])
  expect(fences[0]!.before).toEqual(['Run the **build** first:', '## 2. Method'])
  // Neighbours skip fence markers and go on into the next block's own lines
  expect(fences[0]!.after).toEqual(['Then the config, which is longer than the fold:', 'export const v0 = 0', 'export const v1 = 1'])
  expect(fences[2]!.after).toEqual(['Last words.'])
  // A fence still open while the reply streams is not a block yet
  expect(fencesOf('```ts\nlet a = 1\n').length).toBe(0)
})

test('locate finds each drawn block by its text, and skips what is not drawn', () => {
  const found = locate(DRAWN, fencesOf(REPLY))
  expect(found.map(f => f.fence.lang)).toEqual(['sh', 'ts'])
  expect(found[0]!.path).toEqual([2])
  expect(found[1]!.path).toEqual([4])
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
  expect(locate(drawn, fencesOf(reply)).map(f => f.path)).toEqual([[1]])
})
