import { EditorState, Facet, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { ensureSyntaxTree } from '@codemirror/language'
import { Notice } from '../../../../components/Notice.ts'

/** The page supplies its real read-only preview configuration, including plugins. */
export const previewCopyFactory = Facet.define<() => Extension, (() => Extension) | undefined>({
  combine: values => values[0],
})

function renderedText(fragment: DocumentFragment): string {
  fragment.querySelectorAll('.cm-callout-icon, [hidden]').forEach(node => node.remove())
  fragment.querySelectorAll('.cm-callout .cm-line').forEach(node => node.append('\n'))
  // KaTeX includes both MathML and visual HTML; copy one readable source, not duplicates.
  fragment.querySelectorAll<HTMLElement>('.cm-math').forEach(node => node.replaceWith(node.dataset.mathSource ?? ''))
  fragment.querySelectorAll('button, input, select, textarea, .cm-task-control, .cm-list-bullet, .cm-fenced-top, .cm-fenced-bottom').forEach(node => node.remove())
  fragment.querySelectorAll('br').forEach(node => node.replaceWith('\n'))
  fragment.querySelectorAll('tr').forEach(row => {
    row.replaceWith(Array.from(row.querySelectorAll('th, td'), cell => cell.textContent ?? '').join('\t') + '\n')
  })
  return fragment.textContent ?? ''
}

function measured(view: EditorView): Promise<void> {
  return new Promise(resolve => view.requestMeasure({ read: () => null, write: () => resolve() }))
}

/** Render a document snapshot, then copy the selected source ranges from its preview DOM. */
export async function renderPreviewText(
  source: EditorView,
  ranges = source.state.selection.ranges,
): Promise<string> {
  const factory = source.state.facet(previewCopyFactory)
  if (!factory) throw new Error('当前编辑器未提供预览配置')
  const doc = source.dom.ownerDocument
  const host = doc.createElement('div')
  host.className = 'cm-copy-preview'
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText = 'position:fixed;top:0;left:0;width:800px;height:600px;opacity:0;pointer-events:none;z-index:-1;overflow:hidden'
  doc.body.append(host)
  let preview: EditorView | undefined
  try {
    const state = EditorState.create({ doc: source.state.doc, extensions: [
      factory(), EditorState.readOnly.of(true), EditorView.editable.of(false),
      EditorView.theme({ '&': { height: '600px' }, '.cm-scroller': { overflow: 'auto' } }),
    ] })
    if (!ensureSyntaxTree(state, state.doc.length, 5000)) throw new Error('文档预览解析尚未完成，请稍后重试')
    preview = new EditorView({ state, parent: host })
    const output: string[] = []
    for (const selection of ranges) {
      if (selection.empty) continue
      const pieces = new Map<number, string>()
      let position = selection.from
      while (position <= selection.to) {
        preview.dispatch({ effects: EditorView.scrollIntoView(position, { y: 'start' }) })
        await measured(preview)
        let next = position
        for (const child of Array.from(preview.contentDOM.children)) {
          if (child.classList.contains('cm-gap')) continue
          const from = preview.posAtDOM(child, 0)
          const isLine = child.classList.contains('cm-line')
          const to = isLine ? preview.posAtDOM(child, child.childNodes.length) : preview.lineBlockAt(from).to
          next = Math.max(next, to + 1)
          if (to < selection.from || from > selection.to || pieces.has(from)) continue
          if (from === selection.to && (!isLine || state.doc.lineAt(from).from !== from)) continue
          if (!isLine) {
            const fragment = doc.createDocumentFragment()
            fragment.append(child.cloneNode(true))
            const text = renderedText(fragment).replace(/\n$/, '')
            if (text) pieces.set(from, text)
            continue
          }
          const start = preview.domAtPos(Math.max(from, selection.from))
          const end = preview.domAtPos(Math.min(to, selection.to))
          const range = doc.createRange()
          range.setStart(start.node, start.offset)
          range.setEnd(end.node, end.offset)
          pieces.set(from, renderedText(range.cloneContents()))
        }
        if (preview.viewport.to >= selection.to || next > selection.to) break
        if (next <= position) throw new Error('无法读取完整预览，未复制不完整内容')
        position = next
      }
      output.push([...pieces.entries()].sort((a, b) => a[0] - b[0]).map(([, text]) => text).join('\n'))
    }
    return output.join('\n')
  } finally {
    preview?.destroy()
    host.remove()
  }
}

export async function copyPreviewText(view: EditorView): Promise<void> {
  const text = await renderPreviewText(view)
  const doc = view.dom.ownerDocument
  const clipboard = doc.defaultView?.navigator.clipboard
  if (clipboard?.writeText) return clipboard.writeText(text)
  const input = doc.createElement('textarea')
  input.value = text
  input.style.cssText = 'position:fixed;opacity:0;pointer-events:none'
  doc.body.append(input)
  try {
    input.select()
    if (!doc.execCommand('copy')) throw new Error('无法写入剪贴板')
  } finally { input.remove(); view.focus() }
}

export const previewCopyHandler = EditorView.domEventHandlers({ copy(event, view) {
  if (view.state.selection.main.empty) return false
  event.preventDefault()
  void copyPreviewText(view).catch(error => new Notice(String(error)))
  return true
} })
