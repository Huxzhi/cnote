import { EditorState, StateField, type Range } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import { parseCalloutHeader } from '../../../../lib/cm6/callout.ts'
import { previewCopyFactory } from './previewCopy.ts'
import { detectFrontmatter } from '../../../../lib/cm6/frontmatterState.ts'

const kinds: Record<string, [string, string]> = {
  note: ['#448aff', '✎'], abstract: ['#00b8d4', '≡'], info: ['#00b8d4', 'ⓘ'], todo: ['#448aff', '☐'],
  tip: ['#00bfa5', '✦'], success: ['#00c853', '✓'], question: ['#d99a00', '?'], warning: ['#e99524', '⚠'],
  failure: ['#ef5350', '✕'], danger: ['#ef5350', '⚡'], bug: ['#ef5350', '⚙'], example: ['#9c6ade', '☷'], quote: ['#89929b', '❝'],
}
const aliases: Record<string, string> = { summary: 'abstract', tldr: 'abstract', hint: 'tip', important: 'tip', check: 'success', done: 'success', help: 'question', faq: 'question', caution: 'warning', attention: 'warning', fail: 'failure', missing: 'failure', error: 'danger', cite: 'quote' }
const children = new WeakMap<HTMLElement, EditorView[]>()

class CalloutWidget extends WidgetType {
  readonly raw: string
  readonly previewOnly: boolean
  constructor(raw: string, previewOnly: boolean) { super(); this.raw = raw; this.previewOnly = previewOnly }
  eq(other: CalloutWidget) { return this.raw === other.raw && this.previewOnly === other.previewOnly }
  toDOM(view: EditorView) {
    const lines = this.raw.split('\n')
    const header = parseCalloutHeader(lines[0])!
    const [color, icon] = kinds[aliases[header.type] ?? header.type] ?? kinds.note
    const root = document.createElement('aside')
    root.className = 'cm-callout'
    root.dataset.callout = header.type
    root.style.setProperty('--callout-color', color)
    const title = document.createElement('div')
    title.className = 'cm-callout-title'
    const symbol = document.createElement('span')
    symbol.className = 'cm-callout-icon'
    symbol.setAttribute('aria-hidden', 'true')
    symbol.textContent = icon
    const label = document.createElement('div')
    label.className = 'cm-callout-label'
    title.append(symbol, label)
    const body = document.createElement('div')
    body.className = 'cm-callout-body'
    body.hidden = header.fold === '-'
    root.append(title, body)
    const factory = view.state.facet(previewCopyFactory)
    const editors: EditorView[] = []
    children.set(root, editors)
    const render = (text: string, parent: HTMLElement) => {
      if (!factory) { parent.textContent = text; return null }
      const editor = new EditorView({ parent, state: EditorState.create({ doc: text, extensions: factory() }) })
      editors.push(editor)
      return editor
    }
    const titleEditor = render(header.title, label)
    const bodyEditor = lines.length > 1
      ? render(lines.slice(1).map(line => line.replace(/^ {0,3}> ?/, '')).join('\n'), body) : null
    if (header.fold) {
      const toggle = document.createElement('span')
      toggle.className = 'cm-callout-chevron'
      toggle.setAttribute('aria-hidden', 'true')
      title.classList.add('cm-callout-toggle')
      title.setAttribute('role', 'button')
      title.tabIndex = 0
      const update = () => { title.setAttribute('aria-expanded', String(!body.hidden)) }
      update()
      const flip = () => { body.hidden = !body.hidden; update(); editors.forEach(editor => editor.requestMeasure()); view.requestMeasure() }
      const isAction = (event: MouseEvent) => event.button === 0 && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey
        && !(event.target as Element).closest('a, button, input, textarea, select, .cm-wikilink, .cm-mdlink')
      title.addEventListener('mousedown', event => {
        if (!isAction(event)) return
        event.preventDefault()
        event.stopPropagation()
      }, { capture: true })
      title.addEventListener('click', event => {
        if (!isAction(event)) return
        event.preventDefault()
        event.stopPropagation()
        flip()
      }, { capture: true })
      title.addEventListener('keydown', event => {
        if (event.target !== title || (event.key !== 'Enter' && event.key !== ' ')) return
        event.preventDefault()
        event.stopPropagation()
        flip()
      })
      title.prepend(toggle)
    }
    if (!this.previewOnly) {
      root.classList.add('cm-callout-editable')
      // Capture before the nested read-only editors consume the pointer event.
      root.addEventListener('mousedown', event => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
        const target = event.target as Element
        if (header.fold && title.contains(target)) return
        if (target.closest('button, a, input, textarea, select, .cm-wikilink, .cm-mdlink')) return
        let offset = 2
        if (body.contains(target) && bodyEditor) {
          const pos = bodyEditor.posAtCoords({ x: event.clientX, y: event.clientY }) ?? 0
          const line = bodyEditor.state.doc.lineAt(pos)
          offset = lines.slice(0, line.number).reduce((sum, text) => sum + text.length + 1, 0)
            + (/^ {0,3}> ?/.exec(lines[line.number])?.[0].length ?? 0) + pos - line.from
        } else if (label.contains(target) && titleEditor) {
          const titleStart = lines[0].indexOf(header.title)
          if (titleStart >= 0) offset = titleStart + (titleEditor.posAtCoords({ x: event.clientX, y: event.clientY }) ?? 0)
        }
        const from = view.posAtDOM(root)
        event.preventDefault()
        event.stopPropagation()
        view.dispatch({ selection: { anchor: from + Math.min(offset, this.raw.length) }, scrollIntoView: true })
        view.focus()
      }, { capture: true })
    }
    return root
  }
  destroy(dom: HTMLElement) { children.get(dom)?.forEach(editor => editor.destroy()); children.delete(dom) }
}

export function calloutPreviewExtension(previewOnly: boolean) {
  function build(state: EditorState) {
    const ranges: Range<Decoration>[] = []
    const fm = detectFrontmatter(state)
    syntaxTree(state).iterate({ enter(node) {
      if (node.name !== 'Blockquote' || (fm && node.from < fm.blockTo)) return
      const raw = state.sliceDoc(node.from, node.to)
      if (!parseCalloutHeader(raw.split('\n')[0])) return
      if (!previewOnly && state.selection.ranges.some(range => range.from <= node.to && range.to >= node.from)) return false
      ranges.push(Decoration.replace({ widget: new CalloutWidget(raw, previewOnly), block: true }).range(node.from, node.to))
      return false
    } })
    return Decoration.set(ranges, true)
  }
  return StateField.define({ create: build,
    update: (value, tr) => tr.docChanged || tr.selection || syntaxTree(tr.state) !== syntaxTree(tr.startState) ? build(tr.state) : value,
    provide: field => EditorView.decorations.from(field),
  })
}
