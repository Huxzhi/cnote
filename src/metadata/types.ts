export interface ListItem {
  text: string
  visual: string
  line: number
  lineCount: number
  symbol: string
  signifier: string | null
  status: string | null
  checked: boolean
  task: boolean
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
