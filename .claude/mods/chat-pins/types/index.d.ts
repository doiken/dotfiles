// id is the transcript row's uuid, which is also the UserMessage requestId;
// on a pinned fenced block it is `${row}#${block}`, with row the reply
// block's requestId, block the fence's index among the reply block's
// top-level fences and lang the fence's info word.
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
  lang?: string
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
