import { StateField, type EditorState, type Range } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { Decoration, EditorView } from '@codemirror/view'
import { readColorPrefix } from '../../../../lib/cm6/colorPrefix.ts'
import { detectFrontmatter } from '../../../../lib/cm6/frontmatterState.ts'

export function coloredEmphasisExtension(previewOnly: boolean) {
  const build = (state: EditorState) => {
    const ranges: Range<Decoration>[] = []
    const fm = detectFrontmatter(state)
    syntaxTree(state).iterate({ enter(node) {
      if (fm && node.from < fm.blockTo && node.name !== 'Document') return false
      if (node.name !== 'StrongEmphasis') return
      const open = node.node.firstChild, close = node.node.lastChild
      if (open?.name !== 'EmphasisMark' || close?.name !== 'EmphasisMark') return
      const prefix = readColorPrefix(state.sliceDoc(open.to, Math.min(open.to + 3, close.from)))
      if (!prefix) return
      const from = open.to + prefix.length
      if (from < close.from) ranges.push(Decoration.mark({
        class: `cm-colored-strong cm-colored-strong-${prefix.color}`,
        attributes: { 'data-strong-color': prefix.color },
      }).range(from, close.from))
      if (previewOnly || !state.selection.ranges.some(range => range.from <= node.to && range.to >= node.from)) {
        // The existing live preview owns the ** delimiters; hide only the emoji here.
        ranges.push(Decoration.replace({}).range(open.to, from))
      }
    } })
    return Decoration.set(ranges, true)
  }
  return [StateField.define({
    create: build,
    update: (value, tr) => tr.docChanged || tr.selection || syntaxTree(tr.startState) !== syntaxTree(tr.state) ? build(tr.state) : value,
    provide: field => EditorView.decorations.from(field),
  }), EditorView.baseTheme({
    '.cm-colored-strong': { fontWeight: '700', color: 'var(--cnote-strong-color)' },
    '.cm-colored-strong span': { color: 'var(--cnote-strong-color)' },
    '.cm-colored-strong-red': { '--cnote-strong-color': 'var(--markdown-strong-red-color, #d23d47)' },
    '.cm-colored-strong-orange': { '--cnote-strong-color': 'var(--markdown-strong-orange-color, #b85a0a)' },
    '.cm-colored-strong-yellow': { '--cnote-strong-color': 'var(--markdown-strong-yellow-color, #947000)' },
    '.cm-colored-strong-green': { '--cnote-strong-color': 'var(--markdown-strong-green-color, #25813b)' },
    '.cm-colored-strong-blue': { '--cnote-strong-color': 'var(--markdown-strong-blue-color, #2670c7)' },
    '.cm-colored-strong-purple': { '--cnote-strong-color': 'var(--markdown-strong-purple-color, #8952c4)' },
    '&dark .cm-colored-strong-red': { '--cnote-strong-color': 'var(--markdown-strong-red-color, #ff7b82)' },
    '&dark .cm-colored-strong-orange': { '--cnote-strong-color': 'var(--markdown-strong-orange-color, #ffb36b)' },
    '&dark .cm-colored-strong-yellow': { '--cnote-strong-color': 'var(--markdown-strong-yellow-color, #f0cc64)' },
    '&dark .cm-colored-strong-green': { '--cnote-strong-color': 'var(--markdown-strong-green-color, #80ce91)' },
    '&dark .cm-colored-strong-blue': { '--cnote-strong-color': 'var(--markdown-strong-blue-color, #83baff)' },
    '&dark .cm-colored-strong-purple': { '--cnote-strong-color': 'var(--markdown-strong-purple-color, #c3a0f0)' },
  })]
}
