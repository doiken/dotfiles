// Finding a reply's top-level fenced blocks in the tree another renderer drew
// (prismantis, or the engine's own), by the text the block shows: nothing
// here reads that renderer's keys, labels or layout, only the markdown the
// model wrote (`e.props.text`) and the strings left in the drawn tree.

import type { RenderElement, RenderNode } from 'claude-code'

export type Fence = {
  // Its index among the reply block's closed top-level fences, 0 first
  n: number
  lang: string
  code: string[]
  // Up to three non-blank lines on either side, markdown as written: text
  // that lies outside the block, so an ancestor holding it is too big
  before: string[]
  after: string[]
}

// Opens at column 0 only: an indented fence is a list item's or a quote's
const OPEN = /^(`{3,}|~{3,})(.*)$/
const CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/

const beside = (lines: string[], from: number, step: 1 | -1): string[] => {
  const out: string[] = []
  for (let i = from; i >= 0 && i < lines.length && out.length < 3; i += step) {
    const line = lines[i]!
    if (line.trim() === '' || OPEN.test(line)) continue
    out.push(line)
  }
  return out
}

// The closed fences that open at column 0 (a fence in a list or a quote is
// indented or prefixed, so it is left out); a fence still streaming has no
// close and is left out too
export const fencesOf = (text: string): Fence[] => {
  const lines = text.split('\n')
  const out: Fence[] = []
  let open: { mark: string; lang: string; at: number } | undefined
  lines.forEach((line, i) => {
    if (open === undefined) {
      const m = OPEN.exec(line)
      if (m && !(m[1]!.startsWith('`') && m[2]!.includes('`'))) {
        open = { mark: m[1]!, lang: m[2]!.trim().split(/\s+/)[0] ?? '', at: i }
      }
      return
    }
    const m = CLOSE.exec(line)
    if (m && m[1]![0] === open.mark[0] && m[1]!.length >= open.mark.length) {
      out.push({
        n: out.length,
        lang: open.lang,
        code: lines.slice(open.at + 1, i),
        before: beside(lines, open.at - 1, -1),
        after: beside(lines, i + 1, 1),
      })
      open = undefined
    }
  })
  return out
}

// Markdown marks a renderer drops: links keep their text, headings, list
// markers, quotes and emphasis go
const MARKUP: [RegExp, string][] = [
  [/\[([^\]]*)\]\([^)]*\)/g, '$1'],
  [/^\s{0,3}#{1,6}\s+/, ''],
  [/^\s*(?:[-*+]|\d+[.)])\s+/, ''],
  [/^\s*>\s?/, ''],
  [/\*\*|__|~~|`/g, ''],
]
export const plain = (line: string): string => MARKUP.reduce((s, [re, to]) => s.replace(re, to), line)

// Letters and digits only, lower-cased: what survives colors, padding,
// gutters, wrapping and case changes
export const norm = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

type Tree = { type: string; props?: Record<string, unknown>; children?: RenderNode[] }
const asTree = (node: RenderElement): Tree => node as unknown as Tree

// The text a subtree shows; a Box's children on separate lines
export const textOf = (node: RenderNode): string => {
  if (typeof node === 'string') return node
  const t = asTree(node)
  if (t.type === 'Code') return String(t.props?.source ?? '')
  if (t.type === 'Markdown') return String(t.props?.text ?? '')
  if (t.children === undefined) return ''
  return t.children.map(textOf).join(t.type === 'Text' ? '' : '\n')
}

// One drawn row: a top-level Text, a bare string under a Box, or a line of
// a Code or Markdown leaf; `path` is the child indices from the root
export type Row = { path: number[]; text: string }

export const rowsOf = (node: RenderNode, path: number[] = [], out: Row[] = []): Row[] => {
  if (typeof node === 'string') {
    out.push({ path, text: node })
    return out
  }
  const t = asTree(node)
  if (t.type === 'Text' || t.type === 'Code' || t.type === 'Markdown') {
    for (const line of textOf(node).split('\n')) out.push({ path, text: line })
    return out
  }
  ;(t.children ?? []).forEach((kid, i) => rowsOf(kid, [...path, i], out))
  return out
}

export const at = (root: RenderElement, path: number[]): RenderNode =>
  path.reduce<RenderNode>((node, i) => (typeof node === 'string' ? node : (asTree(node).children ?? [])[i] ?? ''), root)

// Does a drawn row show this code line? The row may carry a gutter number
// or a marker before it, and may be cut short at the right edge
const rowMatches = (row: string, code: string, tight: boolean): boolean => {
  const a = norm(row)
  const b = norm(code)
  if (b.length === 0) return false
  if (tight || b.length < 4) return a === b || (a.endsWith(b) && a.length - b.length <= 4)
  if (a.includes(b)) return true
  const heads = [a, a.replace(/^\d{1,4}/, '')]
  return heads.some(head => head.length >= 8 && b.startsWith(head))
}

const pieces = (lines: string[]): string[] => lines.map(line => norm(plain(line)).slice(0, 12)).filter(p => p.length >= 4)
const holdsAny = (text: string, ps: string[]): boolean => ps.some(p => text.includes(p))

// The largest ancestor of the matched row that shows none of the text
// beside the fence, and still shows the block's third line (or its last):
// the block as drawn, whatever frame the renderer put around it
const wrapPath = (root: RenderElement, rowPath: number[], fence: Fence): number[] | undefined => {
  const code = fence.code.filter(line => line.trim() !== '')
  const must = code[Math.min(2, code.length - 1)]!
  const before = pieces(fence.before)
  const after = pieces(fence.after)
  for (let depth = 1; depth <= rowPath.length; depth++) {
    const path = rowPath.slice(0, depth)
    const node = at(root, path)
    const text = norm(textOf(node))
    if (holdsAny(text, before) || holdsAny(text, after)) continue
    if (!rowsOf(node).some(row => rowMatches(row.text, must, code.length === 1))) return undefined
    return path
  }
  return undefined
}

export type Found = { fence: Fence; path: number[] }

const isPrefix = (a: number[], b: number[]) => a.length <= b.length && a.every((v, i) => v === b[i])

// Each fence's block in the drawn tree, in order; a fence whose text is not
// drawn (a diagram, a chart) or whose block cannot be told apart is left out
export const locate = (root: RenderElement, fences: Fence[]): Found[] => {
  const rows = rowsOf(root)
  const found: Found[] = []
  let cursor = 0
  for (const fence of fences) {
    const code = fence.code.filter(line => line.trim() !== '')
    const [l1, l2] = code
    if (l1 === undefined) continue
    const tight = code.length === 1
    let hit = -1
    for (let r = cursor; r < rows.length; r++) {
      if (!rowMatches(rows[r]!.text, l1, tight)) continue
      if (l2 === undefined || rows.slice(r + 1, r + 4).some(row => rowMatches(row.text, l2, false))) {
        hit = r
        break
      }
    }
    if (hit < 0) continue
    cursor = hit + 1
    const path = wrapPath(root, rows[hit]!.path, fence)
    if (path) found.push({ fence, path })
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
