import { syntaxTree } from '@codemirror/language'
import { StateField, type EditorState } from '@codemirror/state'
import { detectFrontmatter } from '../../../../lib/cm6/frontmatterState.ts'

export interface TagMatch {
  tag: string
  from: number
  to: number
}

const TAG_RE = /(?<!\S)#([a-zA-Z_一-龥][a-zA-Z0-9_一-龥\/-]*)/g

function scanTags(state: EditorState): TagMatch[] {
  const frontmatter = detectFrontmatter(state)
  const bodyStart = frontmatter ? frontmatter.blockTo : 0
  const codeRanges: Array<[number, number]> = []

  syntaxTree(state).iterate({
    from: bodyStart,
    to: state.doc.length,
    enter(node) {
      if (
        node.name === 'FencedCode' ||
        node.name === 'CodeBlock' ||
        node.name === 'InlineCode'
      ) {
        codeRanges.push([node.from, node.to])
        return false
      }
    },
  })

  const bodyText = state.doc.sliceString(bodyStart, state.doc.length)
  const matches: TagMatch[] = []
  TAG_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TAG_RE.exec(bodyText)) !== null) {
    const from =
      bodyStart + match.index + (match[0].length - match[1].length - 1)
    const to = bodyStart + match.index + match[0].length
    if (codeRanges.some(([start, end]) => from >= start && from < end))
      continue
    matches.push({ tag: match[1], from, to })
  }
  return matches
}

export const inlineTagsField = StateField.define<TagMatch[]>({
  create: scanTags,
  update(matches, transaction) {
    if (!transaction.docChanged) return matches
    const next = scanTags(transaction.state)
    if (
      next.length === matches.length &&
      next.every(
        (match, index) =>
          match.tag === matches[index].tag &&
          match.from === matches[index].from,
      )
    )
      return matches
    return next
  },
})
