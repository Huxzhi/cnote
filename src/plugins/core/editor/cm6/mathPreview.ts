import katex from 'katex'
import { StateField, type Range } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import { detectFrontmatter } from '../../../../lib/cm6/frontmatterState.ts'

class MathWidget extends WidgetType {
  constructor(readonlySource: string, display: boolean, editable: boolean) {
    super(); this.source = readonlySource; this.display = display; this.editable = editable
  }
  readonly source: string
  readonly display: boolean
  readonly editable: boolean
  eq(other: MathWidget) { return this.source === other.source && this.display === other.display && this.editable === other.editable }
  toDOM(view: EditorView) {
    const element = document.createElement(this.display ? 'div' : 'span')
    element.className = this.display ? 'cm-math cm-math-block' : 'cm-math cm-math-inline'
    element.dataset.mathSource = this.source
    element.setAttribute('aria-label', this.source)
    katex.render(this.source, element, { displayMode: this.display, throwOnError: false, trust: false, maxExpand: 1000, maxSize: 20 })
    if (this.editable) element.addEventListener('mousedown', event => {
      event.preventDefault()
      const from = view.posAtDOM(element)
      view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, from + (this.display ? 2 : 1)) } })
      view.focus()
    })
    return element
  }
}

export function mathPreviewExtension(previewOnly: boolean) {
  const field = StateField.define({
    create: build,
    update(value, tr) {
      return tr.docChanged || tr.selection || syntaxTree(tr.startState) !== syntaxTree(tr.state) ? build(tr.state) : value
    },
    provide: field => EditorView.decorations.from(field),
  })
  function build(state: import('@codemirror/state').EditorState) {
    const ranges: Range<Decoration>[] = []
    const frontmatter = detectFrontmatter(state)
    syntaxTree(state).iterate({ enter(node) {
      if (frontmatter && node.from < frontmatter.blockTo && node.name !== 'Document') return false
      const display = node.name === 'MathBlock'
      if (!display && node.name !== 'MathInline') return
      if (!previewOnly && state.selection.ranges.some(range => range.from <= node.to && range.to >= node.from)) return false
      const raw = state.sliceDoc(node.from, node.to)
      const source = raw.slice(display ? 2 : 1, display ? -2 : -1).trim()
      ranges.push(Decoration.replace({ widget: new MathWidget(source, display, !previewOnly), block: display }).range(node.from, node.to))
      return false
    } })
    return Decoration.set(ranges, true)
  }
  return [field, EditorView.baseTheme({
    '.cm-math-inline': { display: 'inline-block', position: 'relative', verticalAlign: 'baseline' },
    '.cm-math-block': { overflowX: 'auto', padding: '8px 0' },
    '.cm-math': { cursor: previewOnly ? 'default' : 'text', textIndent: '0' },
    '.cm-math .katex': { color: 'inherit' },
  })]
}
