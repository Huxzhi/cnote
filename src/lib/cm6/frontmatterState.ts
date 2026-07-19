import { StateField, type EditorState } from '@codemirror/state'
import { parseYamlSubset } from '../../metadata/parseFrontmatter.ts'

export interface FrontmatterRange {
  blockFrom: number
  blockTo: number
  yamlFrom: number
  yamlTo: number
}

export interface FrontmatterFieldRange {
  from: number
  to: number
}

export interface FrontmatterState {
  range: FrontmatterRange | null
  yaml: string
  fields: Record<string, unknown>
  fieldRanges: ReadonlyMap<string, FrontmatterFieldRange>
}

export function detectFrontmatter(state: EditorState): FrontmatterRange | null {
  if (state.doc.lines < 3) return null
  const firstLine = state.doc.line(1)
  if (firstLine.text.trim() !== '---') return null
  for (let i = 2; i <= Math.min(state.doc.lines, 100); i++) {
    const line = state.doc.line(i)
    if (line.text.trim() === '---') {
      return {
        blockFrom: firstLine.from,
        blockTo: Math.min(line.to + 1, state.doc.length),
        yamlFrom: firstLine.to + 1,
        yamlTo: line.from,
      }
    }
  }
  return null
}

function readFrontmatterState(state: EditorState): FrontmatterState {
  const range = detectFrontmatter(state)
  if (!range)
    return { range: null, yaml: '', fields: {}, fieldRanges: new Map() }
  const yaml = state.doc.sliceString(range.yamlFrom, range.yamlTo)
  const fieldRanges = new Map<string, FrontmatterFieldRange>()
  const firstLine = state.doc.lineAt(range.yamlFrom).number
  const lastLine = state.doc.lineAt(
    Math.max(range.yamlFrom, range.yamlTo - 1),
  ).number
  for (let number = firstLine; number <= lastLine; number++) {
    const line = state.doc.line(number)
    const match = /^([A-Za-z_][\w-]*)\s*:/.exec(line.text)
    if (match && !fieldRanges.has(match[1]))
      fieldRanges.set(match[1], { from: line.from, to: line.to })
  }
  return {
    range,
    yaml,
    fields: parseYamlSubset(yaml),
    fieldRanges,
  }
}

export const frontmatterStateField = StateField.define<FrontmatterState>({
  create: readFrontmatterState,
  update(value, transaction) {
    return transaction.docChanged
      ? readFrontmatterState(transaction.state)
      : value
  },
})
