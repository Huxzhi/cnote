import { Prec, type ChangeSpec, type EditorState, type TransactionSpec } from '@codemirror/state'
import { keymap } from '@codemirror/view'
import { indentListItem, outdentListItem } from './markdownShortcuts.ts'

export type ParagraphIndentSize = 0 | 2 | 4

export function paragraphIndentChange(state: EditorState, size: ParagraphIndentSize, outdent = false): TransactionSpec | null {
  if (!size || state.readOnly) return null
  const changes: ChangeSpec[] = []
  if (!outdent && state.selection.ranges.every(range => range.empty)) {
    // A plain Tab inserts spaces at the caret, including in the middle of a paragraph.
    for (const range of state.selection.ranges) changes.push({ from: range.head, insert: ' '.repeat(size) })
  } else {
    const lines = new Set<number>()
    for (const range of state.selection.ranges) {
      const first = state.doc.lineAt(range.from).number
      const last = state.doc.lineAt(range.empty ? range.to : Math.max(range.from, range.to - 1)).number
      for (let number = first; number <= last; number++) lines.add(number)
    }
    for (const number of [...lines].sort((a, b) => a - b)) {
      const line = state.doc.line(number)
      if (!outdent) changes.push({ from: line.from, insert: ' '.repeat(size) })
      else {
        const count = line.text.startsWith('\t') ? 1 : Math.min(size, /^ */.exec(line.text)![0].length)
        if (count) changes.push({ from: line.from, to: line.from + count })
      }
    }
  }
  const changeSet = state.changes(changes)
  return { changes: changeSet, selection: state.selection.map(changeSet, 1), scrollIntoView: true, userEvent: 'input.indent' }
}

export function paragraphIndentExtension(getSize: () => ParagraphIndentSize) {
  return Prec.high(keymap.of([
    { key: 'Tab', run(view) {
      if (view.state.readOnly) return false
      if (indentListItem(view)) return true
      const change = paragraphIndentChange(view.state, getSize())
      if (!change) return false
      view.dispatch(change)
      return true
    } },
    { key: 'Shift-Tab', run(view) {
      if (view.state.readOnly) return false
      if (outdentListItem(view)) return true
      const change = paragraphIndentChange(view.state, getSize(), true)
      if (!change) return false
      view.dispatch(change)
      return true
    } },
  ]))
}
