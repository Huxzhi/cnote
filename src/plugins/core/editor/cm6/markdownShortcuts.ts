import { acceptColorCompletion } from './colorCompletion.ts'
import { EditorSelection, Prec, type EditorState, type TransactionSpec } from '@codemirror/state'
import { keymap, type Command } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import { insertNewlineContinueMarkup } from '@codemirror/lang-markdown'
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentLess,
  indentMore,
} from '@codemirror/commands'

const LIST_ITEM_RE = /^\s*(?:[-+*]|\d+[.)])\s+/

function selectionContainsOnlyListItems(state: EditorState): boolean {
  for (const range of state.selection.ranges) {
    const first = state.doc.lineAt(range.from).number
    const last = state.doc.lineAt(Math.max(range.from, range.to - 1)).number
    for (let number = first; number <= last; number++) {
      if (!LIST_ITEM_RE.test(state.doc.line(number).text)) return false
    }
  }
  return true
}

/** 列表项内 Tab 缩进；非列表位置返回 false，让焦点导航等默认行为继续处理。 */
export const indentListItem: Command = (view) =>
  selectionContainsOnlyListItems(view.state) && indentMore(view)

/** 列表项内 Shift-Tab 反向缩进。 */
export const outdentListItem: Command = (view) =>
  selectionContainsOnlyListItems(view.state) && indentLess(view)

/**
 * 切换包裹标记(加粗 `**` / 斜体 `*`),纯函数,对每个选区分别处理:
 *  - 空选区:插入 `marker+marker`,光标落中间;
 *  - 选区内部已被 marker 包裹 / marker 紧贴选区外侧 → 去掉(取消);
 *  - 否则 → 用 marker 包裹选区。
 * 返回值可直接交给 state.update / view.dispatch。
 */
export function toggleMarker(state: EditorState, marker: string): TransactionSpec {
  const len = marker.length
  return state.changeByRange((range) => {
    const { from, to } = range
    if (from === to) {
      return {
        changes: { from, insert: marker + marker },
        range: EditorSelection.cursor(from + len),
      }
    }
    const selected = state.sliceDoc(from, to)
    // 选区自身包含两侧 marker → 去掉
    if (selected.length >= len * 2 && selected.startsWith(marker) && selected.endsWith(marker)) {
      const insert = selected.slice(len, selected.length - len)
      return {
        changes: { from, to, insert },
        range: EditorSelection.range(from, from + insert.length),
      }
    }
    // marker 紧贴在选区外侧 → 去掉外侧
    const before = state.sliceDoc(Math.max(0, from - len), from)
    const after = state.sliceDoc(to, Math.min(state.doc.length, to + len))
    if (before === marker && after === marker) {
      return {
        changes: [
          { from: from - len, to: from },
          { from: to, to: to + len },
        ],
        range: EditorSelection.range(from - len, to - len),
      }
    }
    // 包裹选区
    return {
      changes: [
        { from, insert: marker },
        { from: to, insert: marker },
      ],
      range: EditorSelection.range(from + len, to + len),
    }
  })
}

function toggleCommand(marker: string): Command {
  return (view) => {
    view.dispatch(
      view.state.update(toggleMarker(view.state, marker), {
        scrollIntoView: true,
        userEvent: 'input.toggleMarker',
      }),
    )
    return true
  }
}

export const toggleBold = toggleCommand('**')
export const toggleItalic = toggleCommand('*')

/** Empty list items leave one indentation level per Enter, then leave the list. */
export const exitEmptyListItem: Command = view => {
  const { state } = view
  if (state.readOnly || state.selection.ranges.length !== 1) return false
  const range = state.selection.main
  if (!range.empty) return false
  const line = state.doc.lineAt(range.head)
  const match = /^([ \t]*)(?:[-+*]|\d+[.)])(?:[ \t]+(?:\[[ xX/<>-]\]|[-=~!&](?:[ \t]+[-=~!&])*))?[ \t]*$/.exec(line.text)
  if (!match || range.head < line.from + line.text.trimEnd().length) return false
  for (let node = syntaxTree(state).resolveInner(range.head, -1); node; node = node.parent!) {
    if (['FencedCode', 'CodeBlock', 'InlineCode', 'Table'].includes(node.name)) return false
  }
  if (match[1]) return indentLess(view)
  view.dispatch(state.update({
    changes: { from: line.from, to: line.to, insert: '' },
    selection: EditorSelection.cursor(line.from),
    scrollIntoView: true, userEvent: 'input',
  }))
  return true
}

export const continueJournalPrefix: Command = view => {
  if (view.state.readOnly || view.state.selection.ranges.length !== 1) return false
  const range = view.state.selection.main
  if (!range.empty) return false
  const line = view.state.doc.lineAt(range.head)
  const match = /^([ \t]*[-+*][ \t]+(?:[-=~][ \t]+)+)/.exec(line.text)
  if (!match || range.head < line.from + match[0].length) return false
  for (let node = syntaxTree(view.state).resolveInner(range.head, -1); node; node = node.parent!) {
    if (['FencedCode', 'CodeBlock', 'InlineCode', 'Table'].includes(node.name)) return false
  }
  const empty = !line.text.slice(match[0].length).trim()
  if (empty) return exitEmptyListItem(view)
  const from = range.head
  const insert = `\n${match[0]}`
  view.dispatch(view.state.update({
    changes: { from, to: range.head, insert },
    selection: EditorSelection.cursor(from + insert.length),
    scrollIntoView: true, userEvent: 'input',
  }))
  return true
}

/** 编辑器键位:历史(撤销/重做)+ 标准编辑键 + Markdown 加粗/斜体。 */
export const editorKeymap = [
  history(),
  // Run Markdown continuation before defaultKeymap's generic newline handler.
  Prec.highest(keymap.of([
    { key: 'Enter', run: acceptColorCompletion },
    { key: 'Enter', run: exitEmptyListItem },
    { key: 'Enter', run: continueJournalPrefix },
    { key: 'Enter', run: insertNewlineContinueMarkup },
  ])),
  Prec.high(keymap.of([
    { key: 'Tab', run: indentListItem },
    { key: 'Shift-Tab', run: outdentListItem },
    { key: 'Mod-b', run: toggleBold, preventDefault: true },
    { key: 'Mod-i', run: toggleItalic, preventDefault: true },
    ...historyKeymap,
    ...defaultKeymap,
  ])),
]
