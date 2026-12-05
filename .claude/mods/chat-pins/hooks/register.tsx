import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement, RenderInput, RenderNode, RenderSurface } from 'claude-code'

import type { Item } from '../types'
import { copyLabelPath, endLabel, headOf, locate, norm, replaceAt, topLabel, unitsOf } from './blocks'
import type { Kind, Unit } from './blocks'

// Change the tag when Item's fields change: it declines what an earlier
// version stored, which outlives a reload.
const items = atom({ plugin: 'chat-pins', key: 'items' } as const, [], {
  shape: 'items-1',
})
const last = atom({ plugin: 'chat-pins', key: 'last' } as const, null)
const open = atom({ plugin: 'chat-pins', key: 'unfolded' } as const, [])

const storeKey = (sessionId: string) => `pins:${sessionId}`

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

// Wide (CJK) glyphs take two cells in the terminal
const cells = (ch: string) => ((ch.codePointAt(0) ?? 0) >= 0x2e80 ? 2 : 1)

const fit = (text: string, room: number) => {
  let used = 0
  let out = ''
  for (const ch of text) {
    if (used + cells(ch) > room - 1) return `${out}…`
    used += cells(ch)
    out += ch
  }
  return out
}

const cellsOf = (text: string) => [...text].reduce((sum, ch) => sum + cells(ch), 0)

// A pane entry shows this many rows until unfolded
const FOLD_ROWS = 5

// A block pin's header quotes this many cells of its reply's opening
const HEAD_CELLS = 24

// The head of `text` that fills FOLD_ROWS rows of `width` cells, a line
// wrapping onto ceil(cells / width) rows, and how many rows are left out.
// A code fence the cut leaves open is closed so the markdown still draws
const fold = (text: string, width: number): { text: string; hidden: number } => {
  const lines = text.split('\n')
  const rowsOf = (line: string) => Math.max(1, Math.ceil(cellsOf(line) / Math.max(1, width)))
  const total = lines.reduce((sum, line) => sum + rowsOf(line), 0)
  if (total <= FOLD_ROWS) return { text, hidden: 0 }
  const kept: string[] = []
  let rows = 0
  for (const line of lines) {
    const room = FOLD_ROWS - rows
    if (room <= 0) break
    kept.push(rowsOf(line) <= room ? line : fit(line, room * width))
    rows += Math.min(rowsOf(line), room)
  }
  const fences = kept.filter(line => line.trimStart().startsWith('```')).length
  const head = kept.join('\n')
  return { text: fences % 2 === 1 ? `${head}\n${'`'.repeat(3)}` : head, hidden: total - FOLD_ROWS }
}

const textOf =(content: unknown): string => {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map(block => (block?.type === 'text' ? String(block.text) : ''))
    .join(' ')
}

// prismantis publishes $.prismantis.markdown (its types/index.d.ts); without
// prismantis loaded the call throws and the caller draws the engine's Markdown
async function prismantisMarkdown($: EngineInterface, surface: RenderSurface, text: string, columns: number) {
  try {
    return await $.prismantis.markdown({ surface, text, columns })
  } catch {
    return undefined
  }
}

async function save($: EngineInterface) {
  await $.store.set(storeKey(await $.session.id()), await read($, items))
}

// Bubble borders as prismantis draws them under its nord theme (read from
// its hooks/theme.ts, presets.ts and render.tsx; prismantis publishes no
// colors): a prompt in diffAdded, a reply in the engine's claude color, dim
const PROMPT_BORDER = '#a3be8c'
const REPLY_BORDER = 'claude'

// The pane beside the transcript that shows each pinned row in full
const PANE = 'pins'

async function openPane($: EngineInterface) {
  await $.ui.open({ id: PANE, title: 'pins' })
}

async function push($: EngineInterface, item: Item) {
  await update($, items, list => [item, ...list.filter(one => one.id !== item.id)])
  await save($)
  await openPane($)
}

async function remove($: EngineInterface, id: string) {
  await update($, items, list => list.filter(one => one.id !== id))
  await save($)
  if ((await read($, items)).length === 0) await $.ui.close({ id: PANE })
}

// The key of the Box this mod wraps around a reply's n-th block of a kind,
// and the id of its pin. Items pinned before kinds existed are code
const kindOf = (item: Item): Kind => item.kind ?? 'code'
const blockKey = (row: string, kind: Kind, n: number) => (kind === 'code' ? `block:${row}:${n}` : `block:${row}:${kind}:${n}`)
const blockId = (row: string, kind: Kind, n: number) => (kind === 'code' ? `${row}#${n}` : `${row}#${kind}${n}`)

type AlignSelf = 'auto' | 'flex-start' | 'center' | 'flex-end'
const ALIGN: AlignSelf[] = ['auto', 'flex-start', 'center', 'flex-end']

// A node's own `alignSelf`, as a prop to spread on the Box that wraps it
const alignOf = (node: RenderNode): { alignSelf?: AlignSelf } => {
  if (typeof node === 'string') return {}
  const value = (node as { props?: { alignSelf?: unknown } }).props?.alignSelf
  return ALIGN.includes(value as AlignSelf) ? { alignSelf: value as AlignSelf } : {}
}

// Where the mark sits on a wrapped block that shows no copy label, and how
// the wrap is aligned.
// A code frame: its top-right corner. A list or a table: the top row, a
// space left of the renderer's copy label ("+ ⧉ copy"), measured from the
// drawn label; the corner itself when the top row is the block's own first
// line. A quote: its copy label follows the text on one row, so the wrap is
// made content-sized and the mark sits a space left of that label
const placeOf = (unit: Unit, node: RenderNode): { align: { alignSelf?: AlignSelf }; corner: { top: 0; right: number } } => {
  if (unit.kind === 'code') return { align: alignOf(node), corner: { top: 0, right: 0 } }
  const label = (unit.kind === 'quote' ? endLabel(node) : topLabel(node))?.trim() ?? ''
  const first = norm(unit.lines.find(line => norm(line) !== '') ?? '')
  const isContent = first !== '' && norm(label).includes(first)
  const width = cellsOf(label)
  const right = label === '' || isContent || width > 12 ? 0 : width + 2
  return { align: unit.kind === 'quote' ? { alignSelf: 'flex-start' } : alignOf(node), corner: { top: 0, right } }
}

// A block pin tries its own wrap first; the row's start is the fallback
async function jump($: EngineInterface, item: Item) {
  const row = item.row ?? item.id
  if (item.block !== undefined) {
    const moved = await $.ui.scroll({ to: { key: blockKey(row, kindOf(item), item.block) }, block: 'start' })
    if (!('deny' in moved && moved.deny)) return
  }
  const moved = await $.ui.scroll({ to: { requestId: row }, block: 'start' })
  if ('deny' in moved && moved.deny) $.ui.toast(`pin: ${moved.deny}`)
}

// Each top-level block of the reply (a closed fence, a list, a table, a
// quote), found in the tree beneath by its text (hooks/blocks.ts), wrapped
// in a keyed Box that `jump` scrolls to, with a "+" to pin that block alone,
// placed by `cornerOf`.
// The mark stays visible, dim: a hover reveal lights only inside the nearest
// keyed Box, and the renderer's own block Box beneath keeps its own key
async function withBlockMarks($: EngineInterface, e: RenderInput<'AssistantMessage'>, drawn: RenderElement): Promise<RenderElement> {
  const units = unitsOf(e.props.text)
  if (units.length === 0) return drawn
  const found = locate(drawn, units)
  if (found.length === 0) return drawn
  const { Box, Button } = $.ui.resolve(e)
  const pinned = await read($, items)
  // The reply's opening, shown beside each of its block pins in the pane
  const head = fit(headOf(e.props.text), HEAD_CELLS)
  let tree = drawn
  for (const { unit, path } of found) {
    const id = blockId(e.requestId, unit.kind, unit.n)
    const isPinned = pinned.some(one => one.id === id)
    const item: Item = {
      id,
      row: e.requestId,
      block: unit.n,
      kind: unit.kind,
      lang: unit.lang,
      head,
      isReply: true,
      text: oneLine(unit.lines.find(line => line.trim() !== '') ?? unit.lang ?? unit.kind),
      body: unit.raw,
    }
    const button = (
      <Button
        key={`blockmark:${id}`}
        plain
        dimColor={!isPinned}
        label={isPinned ? '●' : '+'}
        onPress={() => (isPinned ? remove($, id) : push($, item))}
      />
    )
    // Laid in the flow one space left of the block's copy label ("+ ⧉ copy"):
    // the label is wrapped with the mark in a row of its own, so the gap is
    // this row's and not the parent row's, and no width is measured. The
    // block's wrap takes its own alignment, so a content-sized block stays so
    const labelAt = copyLabelPath(tree, path)
    if (labelAt) {
      tree = replaceAt(tree, labelAt, label => (
        <Box flexDirection="row" columnGap={1}>
          {button}
          {label}
        </Box>
      ))
    }
    tree = replaceAt(tree, path, node => {
      const { align, corner } = placeOf(unit, node)
      return (
        <Box key={blockKey(e.requestId, unit.kind, unit.n)} flexDirection="column" {...align}>
          {node}
          {labelAt ? null : <Box position="absolute" {...corner}>{button}</Box>}
        </Box>
      )
    })
  }
  return tree
}

// A mark over the top-left of a transcript row: "+" on hover to pin it,
// "●" while pinned, pressed again to take it off
async function mark(
  $: EngineInterface,
  e: RenderInput<'UserMessage' | 'AssistantMessage'>,
  drawn: RenderElement,
  item: Item,
  at: { left: number } | { right: number },
) {
  const { Box, Button } = $.ui.resolve(e)
  const isPinned = (await read($, items)).some(one => one.id === item.id)
  const reveal = isPinned ? {} : { display: 'none' as const, hover: { display: 'flex' as const } }

  return (
    <Box key={`row:${item.id}`}>
      {drawn}
      <Box position="absolute" top={0} {...at} {...reveal}>
        <Button
          key={`mark:${item.id}`}
          plain
          label={isPinned ? '●' : '+'}
          onPress={() => (isPinned ? remove($, item.id) : push($, item))}
        />
      </Box>
    </Box>
  )
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'pins',
      description: 'Open the pane of pinned rows again',
    })
    await $.command.register({
      name: 'pin',
      description: 'Pin the last prompt to revisit later (args: a memo shown instead of the prompt)',
      argumentHint: '[memo]',
    })
    const stored = await $.store.get(storeKey(await $.session.id()))
    if (Array.isArray(stored)) await update($, items, () => stored as Item[])
    // Unasked, the pane waits for a wide enough terminal
    if (Array.isArray(stored) && stored.length > 0) void openPane($)

    return next(e)
  })

  on('session.append', { door: 'prompt' }, async ($, e, next) => {
    const kept = await next(e)
    const isTyped = e.agentId === undefined && e.message.role === 'user' && !e.message.isMeta
    const body = textOf(kept.message?.content)
    const text = oneLine(body)
    if (isTyped && kept.uuid && text !== '') {
      await update($, last, () => ({ id: kept.uuid, text, body }))
    }

    return kept
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'pins' }, async $ => {
    await openPane($)

    return {}
  })

  on('command.run', { command: 'pin' }, async ($, e) => {
    const prompt = await read($, last)
    if (prompt === null) {
      $.ui.toast('pin: no prompt to pin yet')
      return {}
    }
    const item: Item = { ...prompt, text: oneLine(e.args) || prompt.text }
    await push($, item)
    $.ui.toast(`pinned: ${fit(item.text, 40)}`)

    return {}
  })

  // Placed beside prismantis's bubble labels (bubbleLabels: large):
  // "You  ⬤ " at the right edge, "⬤  Claude" atop a reply's first block
  on('ui.render', { component: 'UserMessage', props: { origin: { kind: 'composer' } } }, async ($, e, next) =>
    mark($, e, await next(e), { id: e.requestId, text: oneLine(e.props.text), body: e.props.text }, { right: 8 }),
  )

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) =>
    mark(
      $,
      e,
      await withBlockMarks($, e, await next(e)),
      { id: e.requestId, text: oneLine(e.props.text), isReply: true, body: e.props.text },
      { left: e.props.isFirstOfReply ? 10 : 0 },
    ),
  )

  // Each pinned row in full, oldest first, drawn as the transcript draws it:
  // a reply through prismantis's markdown when it is loaded, a prompt in a
  // bubble like prismantis's own. The header row moves there or drops it
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Markdown, Text } = $.ui.resolve(e)
    const list = [...(await read($, items))].reverse()
    if (list.length === 0) return <Text dimColor>Nothing pinned.</Text>
    const columns = e.props.bodyColumns
    const unfolded = await read($, open)
    const entries: RenderNode[] = []
    for (const [i, item] of list.entries()) {
      const body = item.body ?? item.text
      // A dim rule with a blank row either side tells one bookmark from the next
      if (i > 0) {
        entries.push(
          <Box key={`rule:${item.id}`} marginY={1}>
            <Text dimColor>{'─'.repeat(columns)}</Text>
          </Box>,
        )
      }
      const header = (
        <Box key={`head:${item.id}`} flexDirection="row" columnGap={1}>
          <Text bold>{i + 1}</Text>
          <Text bold color={item.isReply ? REPLY_BORDER : PROMPT_BORDER}>{item.isReply ? 'Claude' : 'You'}</Text>
          {item.head ? <Text dimColor>{`「${item.head}」`}</Text> : null}
          <Button key={`go:${item.id}`} label="移動" onPress={() => jump($, item)} />
          <Button key={`drop:${item.id}`} label="x" onPress={() => remove($, item.id)} />
        </Box>
      )
      // The frame and paddingX take 2 cells each side
      const inner = columns - 4
      const isOpen = unfolded.includes(item.id)
      const folded = fold(body, inner)
      const shown = isOpen ? body : folded.text
      // At the end of the text, as prismantis folds a long block
      const toggle = folded.hidden > 0 && (
        <Box key={`fold:${item.id}`}>
          <Button
            key={`fold:${item.id}`}
            label={isOpen ? 'show less' : `+${folded.hidden} more lines`}
            onPress={() => update($, open, ids => (ids.includes(item.id) ? ids.filter(id => id !== item.id) : [...ids, item.id]))}
          />
        </Box>
      )
      if (item.isReply) {
        const drawn = (await prismantisMarkdown($, e.surface, shown, inner)) ?? <Markdown text={shown} />
        entries.push(
          <Box key={`entry:${item.id}`} flexDirection="column">
            {header}
            <Box borderStyle="round" borderColor={REPLY_BORDER} borderDimColor paddingX={1} flexDirection="column">
              {drawn}
              {toggle}
            </Box>
          </Box>,
        )
      } else {
        entries.push(
          <Box key={`entry:${item.id}`} flexDirection="column" alignItems="flex-end">
            {header}
            <Box borderStyle="round" borderColor={PROMPT_BORDER} paddingX={1} flexDirection="column">
              <Text>{shown}</Text>
              {toggle}
            </Box>
          </Box>,
        )
      }
    }

    return (
      <Box flexDirection="column">
        {entries}
      </Box>
    )
  })
}
