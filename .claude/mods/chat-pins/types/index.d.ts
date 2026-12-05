// id is the transcript row's uuid, which is also the UserMessage requestId;
// on a pinned block it is `${row}#${block}` for code and
// `${row}#${kind}${block}` for the rest, with row the reply block's
// requestId, kind the block's kind (absent on pins made before kinds
// existed: code), block its index among the reply block's top-level blocks
// of that kind and lang a fence's info word.
// isReply marks a block of Claude's reply; absent on a typed prompt.
// text is one line (a memo, a toast); body is the row as written, for the pane
// (absent on items pinned before the pane existed)
export type Item = {
  id: string
  text: string
  isReply?: boolean
  body?: string
  row?: string
  block?: number
  kind?: 'code' | 'list' | 'table' | 'quote'
  lang?: string
  // the reply's opening line, cut short, shown beside a block pin in the pane
  head?: string
}

declare module 'claude-code' {
  interface PluginState {
    'chat-pins': {
      items: Shaped<Item[]>
      last: Item | null
      // ids of the pane's entries unfolded to their full text, this session only
      unfolded: string[]
    }
  }
}
