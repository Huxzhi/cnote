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
  from: number
  to: number
}
