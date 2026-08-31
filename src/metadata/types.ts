export interface ListItem {
  kind: 'list' | 'task' | 'bujo'
  text: string
  visual: string
  line: number
  lineCount: number
  /** Closest preceding Markdown heading, or null before the first heading. */
  heading: string | null
  /** Parent list item's zero-based line number; null for a root item. */
  parent: number | null
  /** Direct child list items, in source order. */
  children: ListItem[]
  symbol: string
  signifier: string | null
  status: string | null
  checked: boolean
  fields: Record<string, string>
  tags: string[]
}

export interface FileMeta {
  kind: 'file' | 'folder'
  name: string
  path: string
  mtime: number
  size?: number
  aliases?: string[]
}

export interface WikiLinkInfo {
  target: string
  alias?: string
  anchor?: string
  headingPath: string[]
  lineTags: string[]
  context: WikiLinkContext
  from: number
  to: number
}

/** One explicit tag occurrence retained for contextual tag references. */
export interface TagReference {
  tag: string
  source: 'inline'
  context: WikiLinkContext
  from: number
  to: number
}

/** Source lines captured when an outlink is parsed. */
export interface WikiLinkContext {
  before: string | null
  line: string
  after: string | null
}
