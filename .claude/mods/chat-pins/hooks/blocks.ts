// Finding a reply's top-level blocks (fenced code, lists, tables, quotes) in
// the tree another renderer drew (prismantis, or the engine's own), by the
// text each block shows: nothing here reads that renderer's keys, labels or
// layout beyond the generic flex direction, only the markdown the model
// wrote (`e.props.text`) and the strings left in the drawn tree.

import type { RenderElement, RenderNode } from 'claude-code'

export type Kind = 'code' | 'list' | 'table' | 'quote'

export type Unit = {
  kind: Kind
  // Its index among the reply block's units of this kind, 0 first
  n: number
  // A fence's info word; empty otherwise
  lang: string
  // The block's markdown as written, for the pane
  raw: string
  // The lines a renderer shows, markup dropped: what the drawn rows are
  // matched against
  lines: string[]
  // Up to three non-blank lines on either side, markdown as written: text
  // that lies outside the block, so an ancestor holding it is too big
  before: string[]
  after: string[]
}

// Opens at column 0 only: an indented fence is a list item's or a quote's
const OPEN = /^(`{3,}|~{3,})(.*)$/
const CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/
const LIST_ITEM = /^( {0,3})(?:[-*+]|\d+[.)])\s+\S/
const LIST_LINE = /^\s*(?:[-*+]|\d+[.)])\s+/
const INDENTED = /^ {2,}\S/
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
const QUOTE = /^ {0,3}>/

const isBlank = (line: string) => line.trim() === ''

const beside = (lines: string[], from: number, step: 1 | -1): string[] => {
  const out: string[] = []
  for (let i = from; i >= 0 && i < lines.length && out.length < 3; i += step) {
    const line = lines[i]!
    if (isBlank(line) || OPEN.test(line) || TABLE_SEP.test(line)) continue
    out.push(line)
  }
  return out
}

// Markdown marks a renderer drops: links keep their text, headings, list
// markers, task boxes, quotes and emphasis go
const MARKUP: [RegExp, string][] = [
  [/\[([^\]]*)\]\([^)]*\)/g, '$1'],
  [/^\s{0,3}#{1,6}\s+/, ''],
  [/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s*)?/, ''],
  [/^\s*>\s?/, ''],
  [/\*\*|__|~~|`/g, ''],
]
export const plain = (line: string): string => MARKUP.reduce((s, [re, to]) => s.replace(re, to), line)

// Letters and digits only, lower-cased: what survives colors, padding,
// gutters, markers, rules, wrapping and case changes
export const norm = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

const unquoted = (line: string) => line.replace(/^ {0,3}>\s?/, '')

// The top-level blocks a renderer gives a frame of their own: a closed fence
// at column 0, a list, a table, a quote. Headings and paragraphs are the
// text between them. A fence still streaming has no close and ends the scan
export const unitsOf = (text: string): Unit[] => {
  const lines = text.split('\n')
  const out: Unit[] = []
  const counts: Record<Kind, number> = { code: 0, list: 0, table: 0, quote: 0 }
  const push = (kind: Kind, from: number, to: number, shown: string[], lang = '') => {
    out.push({
      kind,
      n: counts[kind]++,
      lang,
      raw: lines.slice(from, to).join('\n'),
      lines: shown,
      before: beside(lines, from - 1, -1),
      after: beside(lines, to, 1),
    })
  }
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    const fence = OPEN.exec(line)
    if (fence && !(fence[1]!.startsWith('`') && fence[2]!.includes('`'))) {
      const mark = fence[1]!
      let j = i + 1
      for (; j < lines.length; j++) {
        const m = CLOSE.exec(lines[j]!)
        if (m && m[1]![0] === mark[0] && m[1]!.length >= mark.length) break
      }
      if (j >= lines.length) return out
      push('code', i, j + 1, lines.slice(i + 1, j), fence[2]!.trim().split(/\s+/)[0] ?? '')
      i = j + 1
      continue
    }
    if (line.includes('|') && !isBlank(line) && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]!)) {
      let j = i + 2
      while (j < lines.length && !isBlank(lines[j]!) && lines[j]!.includes('|')) j++
      push('table', i, j, lines.slice(i, j).filter((_, k) => k !== 1))
      i = j
      continue
    }
    if (LIST_ITEM.test(line)) {
      let j = i + 1
      while (j < lines.length) {
        const next = lines[j]!
        if (LIST_LINE.test(next) || INDENTED.test(next)) j++
        else if (isBlank(next) && j + 1 < lines.length && (LIST_LINE.test(lines[j + 1]!) || INDENTED.test(lines[j + 1]!))) j++
        else break
      }
      push('list', i, j, lines.slice(i, j).filter(one => !isBlank(one)).map(plain))
      i = j
      continue
    }
    if (QUOTE.test(line)) {
      let j = i + 1
      while (j < lines.length && QUOTE.test(lines[j]!)) j++
      push('quote', i, j, lines.slice(i, j).map(unquoted).filter(one => !isBlank(one)).map(plain))
      i = j
      continue
    }
    i++
  }
  return out
}

// The reply's opening, markup dropped: its first line that is not a fence
// marker or a table rule, to tell one reply's pins from another's
export const headOf = (text: string): string => {
  const line = text.split('\n').find(one => !isBlank(one) && !OPEN.test(one) && !TABLE_SEP.test(one))
  if (line === undefined) return ''
  // Heading marks, links and emphasis go; a list marker or a number stays,
  // since it is how the reply reads
  return line
    .replace(/^\s{0,3}#{1,6}\s+/, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

type Tree = { type: string; props?: Record<string, unknown>; children?: RenderNode[] }
const asTree = (node: RenderElement): Tree => node as unknown as Tree
const isLeaf = (t: Tree) => t.type === 'Text' || t.type === 'Code' || t.type === 'Markdown'
const isRowBox = (t: Tree) => t.type === 'Box' && t.props?.flexDirection === 'row'
const isLeafNode = (node: RenderNode) => typeof node === 'string' || isLeaf(asTree(node))
const isLabel = (node: RenderNode) => typeof node !== 'string' && asTree(node).type === 'Button'

// A row Box read as one drawn row: a gutter beside its code line, a table
// row of cell Boxes. Only a shallow one (leaves, or Boxes of leaves): a
// renderer's reply frame is a row Box too, holding every block, and must
// not collapse into one row
const isShallowBox = (node: RenderNode): boolean => {
  if (typeof node === 'string') return false
  const t = asTree(node)
  return t.type === 'Box' && (t.children ?? []).every(kid => isLeafNode(kid) || isLabel(kid))
}
const isOneRow = (t: Tree) => isRowBox(t) && (t.children ?? []).every(kid => isLeafNode(kid) || isShallowBox(kid))

// The text a subtree shows; a column Box's children on separate lines, a
// row Box's side by side
export const textOf = (node: RenderNode): string => {
  if (typeof node === 'string') return node
  const t = asTree(node)
  if (t.type === 'Code') return String(t.props?.source ?? '')
  if (t.type === 'Markdown') return String(t.props?.text ?? '')
  if (t.children === undefined) return ''
  return t.children.map(textOf).join(t.type === 'Text' || isRowBox(t) ? '' : '\n')
}

// One drawn row: a top-level Text, a bare string under a Box, a line of a
// Code or Markdown leaf, or a shallow row Box (a gutter and its code line, a
// table's cells) read as one; `path` is the child indices from the root
export type Row = { path: number[]; text: string }

export const rowsOf = (node: RenderNode, path: number[] = [], out: Row[] = []): Row[] => {
  if (typeof node === 'string') {
    out.push({ path, text: node })
    return out
  }
  const t = asTree(node)
  if (isLeaf(t) || isOneRow(t)) {
    for (const line of textOf(node).split('\n')) out.push({ path, text: line })
    return out
  }
  ;(t.children ?? []).forEach((kid, i) => rowsOf(kid, [...path, i], out))
  return out
}

// The copy affordance a renderer draws on a block, by the glyph that opens
// its visible label (prismantis: `⧉ copy`, `⧉ md`, `⧉ source`, `▣ png`):
// the path of the first such leaf under `path` whose parent is a Box, so
// an element can be laid in the flow beside it
const COPY_GLYPH = /^\s*[⧉▣]/

// What a label-like leaf shows: a string, a Text's text, a Button's label
export const labelText = (node: RenderNode): string | undefined => {
  if (typeof node === 'string') return node
  const t = asTree(node)
  if (t.type === 'Text') return textOf(node)
  if (t.type === 'Button') return typeof t.props?.label === 'string' ? t.props.label : undefined
  return undefined
}

export const copyLabelPath = (root: RenderElement, path: number[]): number[] | undefined => {
  const walk = (node: RenderNode, at: number[], parentIsBox: boolean): number[] | undefined => {
    if (typeof node === 'string') return undefined
    const t = asTree(node)
    if (t.type === 'Text' || t.type === 'Button') return parentIsBox && COPY_GLYPH.test(labelText(node) ?? '') ? at : undefined
    if (t.type !== 'Box') return undefined
    for (const [i, kid] of (t.children ?? []).entries()) {
      const hit = walk(kid, [...at, i], true)
      if (hit) return hit
    }
    return undefined
  }
  return walk(at(root, path), path, false)
}

// The text at the end of a block's top row, when that row holds only labels:
// a renderer's copy label above a list or a table. Descends first children
// to the first shallow Box and reads its last leaf; a bare leaf first child
// is the row itself (the block's first line, for the caller to tell apart)
export const topLabel = (node: RenderNode): string | undefined => {
  if (typeof node === 'string') return undefined
  const t = asTree(node)
  if (t.type !== 'Box') return undefined
  const first = (t.children ?? [])[0]
  if (first === undefined) return undefined
  if (isLeafNode(first) || isLabel(first)) return labelText(first) ?? textOf(first)
  if (isShallowBox(first)) {
    const kids = asTree(first as RenderElement).children ?? []
    const last = kids[kids.length - 1]
    return last === undefined ? undefined : labelText(last) ?? textOf(last)
  }
  return topLabel(first)
}

// The text of a row Box's last leaf: a renderer's copy label beside a quote
export const endLabel = (node: RenderNode): string | undefined => {
  if (typeof node === 'string') return undefined
  const t = asTree(node)
  if (!isRowBox(t)) return undefined
  const kids = t.children ?? []
  const last = kids[kids.length - 1]
  return last !== undefined && (isLeafNode(last) || isLabel(last)) ? labelText(last) ?? textOf(last) : undefined
}

export const at = (root: RenderElement, path: number[]): RenderNode =>
  path.reduce<RenderNode>((node, i) => (typeof node === 'string' ? node : (asTree(node).children ?? [])[i] ?? ''), root)

// Does a drawn row show this line? The row may carry a gutter number, a
// marker or a short button label beside it, and may be cut at the right
// edge. `tight` (a one-line block) allows little beside the line, so a
// paragraph quoting it is not taken for it
const rowMatches = (row: string, line: string, tight: boolean): boolean => {
  const a = norm(row)
  const b = norm(line)
  if (b.length === 0) return false
  if (tight || b.length < 4) return a === b || (a.includes(b) && a.length - b.length <= 6)
  if (a.includes(b)) return true
  const heads = [a, a.replace(/^\d{1,4}/, '')]
  return heads.some(head => head.length >= 8 && b.startsWith(head))
}

const pieces = (lines: string[]): string[] => lines.map(line => norm(plain(line)).slice(0, 12)).filter(p => p.length >= 4)
const holdsAny = (text: string, ps: string[]): boolean => ps.some(p => text.includes(p))

// The largest ancestor of the matched row that shows none of the text
// beside the block, and still shows the block's third line (or its last):
// the block as drawn, whatever frame the renderer put around it
const wrapPath = (root: RenderElement, rowPath: number[], unit: Unit, shown: string[]): number[] | undefined => {
  const must = shown[Math.min(2, shown.length - 1)]!
  const before = pieces(unit.before)
  const after = pieces(unit.after)
  for (let depth = 1; depth <= rowPath.length; depth++) {
    const path = rowPath.slice(0, depth)
    const node = at(root, path)
    const text = norm(textOf(node))
    if (holdsAny(text, before) || holdsAny(text, after)) continue
    if (!rowsOf(node).some(row => rowMatches(row.text, must, shown.length === 1))) return undefined
    return path
  }
  return undefined
}

export type Found = { unit: Unit; path: number[] }

const isPrefix = (a: number[], b: number[]) => a.length <= b.length && a.every((v, i) => v === b[i])

// Each unit's block in the drawn tree, in order; a unit whose text is not
// drawn (a diagram, a chart) or whose block cannot be told apart is left out
export const locate = (root: RenderElement, units: Unit[]): Found[] => {
  const rows = rowsOf(root)
  const found: Found[] = []
  let cursor = 0
  for (const unit of units) {
    const shown = unit.lines.filter(line => norm(line) !== '')
    const [l1, l2] = shown
    if (l1 === undefined) continue
    const tight = shown.length === 1
    let hit = -1
    for (let r = cursor; r < rows.length; r++) {
      if (!rowMatches(rows[r]!.text, l1, tight)) continue
      // The second line follows within a few rows, or shares the row (a
      // block a renderer lays out as one row Box)
      if (l2 === undefined || rows.slice(r, r + 4).some(row => rowMatches(row.text, l2, false))) {
        hit = r
        break
      }
    }
    if (hit < 0) continue
    cursor = hit + 1
    const path = wrapPath(root, rows[hit]!.path, unit, shown)
    if (path) found.push({ unit, path })
  }
  // One block inside another's is a misjudged wrap: keep neither
  return found.filter(one => !found.some(other => other !== one && (isPrefix(one.path, other.path) || isPrefix(other.path, one.path))))
}

// The tree with the node at `path` replaced by `wrap(node)`
export const replaceAt = (root: RenderElement, path: number[], wrap: (node: RenderNode) => RenderNode): RenderElement => {
  const step = (node: RenderNode, rest: number[]): RenderNode => {
    if (rest.length === 0) return wrap(node)
    if (typeof node === 'string') return node
    const t = asTree(node)
    const [i, ...tail] = rest
    const children = (t.children ?? []).map((kid, j) => (j === i ? step(kid, tail) : kid))
    return { ...t, children } as unknown as RenderElement
  }
  return step(root, path) as RenderElement
}
