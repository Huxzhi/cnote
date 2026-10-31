import { StateEffect, StateField, type EditorState, type Range } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view'
import type { App } from '../../../../App.ts'
import { detectFrontmatter } from '../../../../lib/cm6/frontmatterState.ts'
import { highlightColorPrefix } from '../../../../lib/cm6/highlightParser.ts'

export function textHighlightExtension(app: App, previewOnly: boolean) {
  const refresh = StateEffect.define<void>()
  function build(state: EditorState) {
    if (!app.isTextHighlightEnabled()) return Decoration.none
    const ranges: Range<Decoration>[] = []
    const fm = detectFrontmatter(state)
    syntaxTree(state).iterate({ enter(node) {
      if (fm && node.from < fm.blockTo && node.name !== 'Document') return false
      if (node.name !== 'Highlight') return
      const prefix = highlightColorPrefix(state.sliceDoc(node.from + 2, Math.min(node.from + 5, node.to - 2)))
      const contentFrom = node.from + 2 + (prefix?.length ?? 0)
      if (contentFrom < node.to - 2) {
        ranges.push(Decoration.mark({
          class: `cm-text-highlight${prefix ? ` cm-text-highlight-${prefix.color}` : ''}`,
          attributes: prefix ? { 'data-highlight-color': prefix.color } : {},
        }).range(contentFrom, node.to - 2))
      }
      if (previewOnly || !state.selection.ranges.some(range => range.from <= node.to && range.to >= node.from)) {
        ranges.push(Decoration.replace({}).range(node.from, contentFrom), Decoration.replace({}).range(node.to - 2, node.to))
      }
    } })
    return Decoration.set(ranges, true)
  }
  const field = StateField.define({ create: build,
    update: (value, tr) => tr.docChanged || tr.selection || tr.effects.some(effect => effect.is(refresh)) || syntaxTree(tr.startState) !== syntaxTree(tr.state) ? build(tr.state) : value,
    provide: field => EditorView.decorations.from(field),
  })
  return [field, ViewPlugin.define(view => {
    let alive = true
    const stop = app.on('editor-highlight-change', () => { if (alive) view.dispatch({ effects: refresh.of() }) })
    return { destroy() { alive = false; stop() } }
  }), EditorView.baseTheme({
    '.cm-text-highlight': { backgroundColor: 'var(--markdown-highlight-background, rgba(255, 213, 0, 0.35))', borderRadius: '2px' },
    '.cm-text-highlight-red': { backgroundColor: 'var(--markdown-highlight-red-background, rgba(244, 67, 54, 0.3))' },
    '.cm-text-highlight-orange': { backgroundColor: 'var(--markdown-highlight-orange-background, rgba(255, 152, 0, 0.35))' },
    '.cm-text-highlight-yellow': { backgroundColor: 'var(--markdown-highlight-yellow-background, rgba(255, 213, 0, 0.35))' },
    '.cm-text-highlight-green': { backgroundColor: 'var(--markdown-highlight-green-background, rgba(76, 175, 80, 0.3))' },
    '.cm-text-highlight-blue': { backgroundColor: 'var(--markdown-highlight-blue-background, rgba(33, 150, 243, 0.3))' },
    '.cm-text-highlight-purple': { backgroundColor: 'var(--markdown-highlight-purple-background, rgba(156, 106, 222, 0.35))' },
  })]
}
