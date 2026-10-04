import { EditorSelection } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { isolateHistory } from '@codemirror/commands'
import {
  Bold,
  CheckSquare,
  ClipboardPaste,
  Code2,
  Copy,
  Heading1,
  Heading2,
  Heading3,
  Image,
  Italic,
  Link,
  List,
  ListOrdered,
  Minus,
  Pilcrow,
  Plus,
  Quote,
  Scissors,
  Strikethrough,
  Table2,
  TextSelect,
  type IconNode,
} from 'lucide'
import type { App } from '../../../../App.ts'
import { Menu } from '../../../../components/Menu.ts'
import { Notice } from '../../../../components/Notice.ts'
import { listsField } from '../../../../lib/cm6/listsField.ts'
import { TASK_STATUSES, changeTaskStatus } from '../../../../lib/taskStatus.ts'
import type { WorkspaceLeaf } from '../../../../workspace/runtime.ts'
import { linePrefixChange } from './lineFormat.ts'
import { toggleMarker } from './markdownShortcuts.ts'
import { markdownPlainText } from './plainText.ts'

export type MarkdownEditorContextMenuSection =
  | 'insert'
  | 'format'
  | 'clipboard'
  | 'root'

export interface MarkdownEditorContextMenuContext {
  app: App
  leaf: WorkspaceLeaf
  view: EditorView
  sourcePath: string | undefined
  position: number
  selection: {
    from: number
    to: number
    text: string
  }
}

export interface MarkdownEditorContextMenuCommand {
  id: string
  name: string
  section?: MarkdownEditorContextMenuSection
  order?: number
  icon?: IconNode
  shortcut?: string
  check?: (context: MarkdownEditorContextMenuContext) => boolean
  run: (
    context: MarkdownEditorContextMenuContext,
  ) => void | Promise<void>
}

export class MarkdownEditorContextMenuRegistry {
  private readonly commands = new Map<
    string,
    MarkdownEditorContextMenuCommand
  >()

  register(command: MarkdownEditorContextMenuCommand): () => void {
    const id = command.id.trim()
    if (!id) throw new Error('Editor context menu command id cannot be empty')
    if (this.commands.has(id))
      throw new Error(`Editor context menu command "${id}" already registered`)
    const registered = { ...command, id }
    this.commands.set(id, registered)
    return () => {
      if (this.commands.get(id) === registered) this.commands.delete(id)
    }
  }

  list(): readonly MarkdownEditorContextMenuCommand[] {
    return [...this.commands.values()].sort(compareCommands)
  }
}

interface ContextMenuOptions {
  app: App
  leaf: WorkspaceLeaf
  sourcePath: () => string | undefined
  registry: MarkdownEditorContextMenuRegistry
}

export function createMarkdownEditorContextMenu(
  options: ContextMenuOptions,
) {
  let taskRange: { from: number; to: number; text: string; invalid: boolean } | null = null
  return [EditorView.updateListener.of(update => {
    if (!taskRange || !update.docChanged) return
    taskRange.from = update.changes.mapPos(taskRange.from, 1)
    taskRange.to = update.changes.mapPos(taskRange.to, -1)
    taskRange.invalid ||= taskRange.from > taskRange.to ||
      update.state.sliceDoc(taskRange.from, taskRange.to) !== taskRange.text
  }), EditorView.domEventHandlers({
    contextmenu(event, view) {
      const target = event.target as Element | null
      const taskCheckbox = target?.closest('input.cm-task-checkbox')
      if (!taskCheckbox && target?.closest('input, textarea, select')) return false
      const nestedEditor = target?.closest<HTMLElement>('[contenteditable="true"]')
      if (nestedEditor && !nestedEditor.classList.contains('cm-content'))
        return false
      const position = taskCheckbox ? view.posAtDOM(taskCheckbox) : view.posAtCoords({
        x: event.clientX,
        y: event.clientY,
      }) ?? view.state.selection.main.head
      const selected = view.state.selection.main
      if (!taskCheckbox && (position < selected.from || position > selected.to)) {
        view.dispatch({ selection: { anchor: position } })
      }
      const selection = view.state.selection.main
      const context: MarkdownEditorContextMenuContext = {
        app: options.app,
        leaf: options.leaf,
        view,
        sourcePath: options.sourcePath(),
        position,
        selection: {
          from: selection.from,
          to: selection.to,
          text: view.state.sliceDoc(selection.from, selection.to),
        },
      }
      const line = view.state.doc.lineAt(position)
      taskRange = { from: line.from, to: line.to, text: line.text, invalid: false }
      showContextMenu(event, context, options.registry.list(), taskRange, options.sourcePath)
      return true
    },
  })]
}

function showContextMenu(
  event: MouseEvent,
  context: MarkdownEditorContextMenuContext,
  registered: readonly MarkdownEditorContextMenuCommand[],
  taskRange: { from: number; to: number; text: string; invalid: boolean },
  sourcePath: () => string | undefined,
): void {
  const menu = new Menu()
  const commands = [...defaultCommands(), ...registered]
  const insert = commandsForSection(commands, 'insert')
  const format = commandsForSection(commands, 'format')
  const clipboard = commandsForSection(commands, 'clipboard')
  const root = commandsForSection(commands, 'root')

  const doc = context.view.state.doc
  const line = doc.lineAt(context.position)
  const task = context.view.state.field(listsField, false)?.find(item =>
    item.kind === 'task' && item.line === line.number - 1)
  if (task && !context.view.state.readOnly) {
    menu.addItem(item => item.setTitle('任务状态').setIcon(CheckSquare).setSubmenu(submenu => {
      for (const status of TASK_STATUSES) {
        submenu.addItem(item => item.setTitle(status.label)
          .setChecked(status.marker === (task.checked ? 'x' : task.status))
          .onClick(() => {
            try {
              const view = context.view
              if (view.state.readOnly || taskRange.invalid || sourcePath() !== context.sourcePath)
                throw new Error('任务已变化，请重新右键选择任务状态')
              if (status.marker === task.status || (task.checked && status.marker === 'x')) return
              const currentLine = view.state.doc.lineAt(taskRange.from)
              const updated = changeTaskStatus(view.state.doc.toString(), {
                line: currentLine.number - 1, status: task.status, text: task.visual || task.text, sourceText: task.text,
              }, status.marker)
              view.dispatch({
                changes: { from: currentLine.from, to: currentLine.to, insert: updated.split('\n')[currentLine.number - 1] },
                annotations: isolateHistory.of('full'),
                userEvent: 'input.task-status',
              })
              view.focus()
            } catch (error) { new Notice(error instanceof Error ? error.message : String(error)) }
          }))
      }
    }))
    menu.addSeparator()
  }

  if (insert.length > 0) {
    menu.addItem((item) => item
      .setTitle('添加')
      .setIcon(Plus)
      .setSubmenu((submenu) => addCommands(submenu, insert, context)))
  }
  if (format.length > 0) {
    menu.addItem((item) => item
      .setTitle('更改格式')
      .setIcon(Pilcrow)
      .setSubmenu((submenu) => addCommands(submenu, format, context)))
  }
  if (insert.length > 0 || format.length > 0) menu.addSeparator()
  addCommands(menu, clipboard, context)
  if (root.length > 0) {
    if (clipboard.length > 0) menu.addSeparator()
    addCommands(menu, root, context)
  }
  menu.showAtMouseEvent(event)
}

function addCommands(
  menu: Menu,
  commands: readonly MarkdownEditorContextMenuCommand[],
  context: MarkdownEditorContextMenuContext,
): void {
  for (const command of commands) {
    const enabled = command.check?.(context) ?? true
    menu.addItem((item) => {
      item.setTitle(command.name).setDisabled(!enabled)
      if (command.icon) item.setIcon(command.icon)
      if (command.shortcut) item.setShortcut(command.shortcut)
      item.onClick(async () => {
        if (!enabled) return
        try {
          await command.run(context)
        } catch (error) {
          console.error(`Editor context menu command "${command.id}" failed:`, error)
        }
      })
    })
  }
}

function commandsForSection(
  commands: readonly MarkdownEditorContextMenuCommand[],
  section: MarkdownEditorContextMenuSection,
): MarkdownEditorContextMenuCommand[] {
  return commands
    .filter((command) => (command.section ?? 'root') === section)
    .sort(compareCommands)
}

function compareCommands(
  left: MarkdownEditorContextMenuCommand,
  right: MarkdownEditorContextMenuCommand,
): number {
  return (left.order ?? 0) - (right.order ?? 0) ||
    left.id.localeCompare(right.id)
}

function defaultCommands(): MarkdownEditorContextMenuCommand[] {
  return [
    insertCommand('link', '链接', Link, 10, (context) =>
      wrapSelection(context.view, '[[', ']]')),
    insertCommand('image', '图片', Image, 20, (context) =>
      wrapSelection(context.view, '![[', ']]')),
    insertCommand('code-block', '代码块', Code2, 30, (context) =>
      insertBlock(context.view, '```\n\n```', 4)),
    insertCommand('table', '表格', Table2, 40, (context) =>
      insertBlock(
        context.view,
        '| 列 1 | 列 2 |\n| --- | --- |\n|  |  |',
      )),
    insertCommand('divider', '分隔线', Minus, 50, (context) =>
      insertBlock(context.view, '---')),
    formatCommand('bold', '粗体', Bold, 10, 'Ctrl+B', (context) =>
      toggleMarkdownMarker(context.view, '**')),
    formatCommand('italic', '斜体', Italic, 20, 'Ctrl+I', (context) =>
      toggleMarkdownMarker(context.view, '*')),
    formatCommand('strikethrough', '删除线', Strikethrough, 30, undefined,
      (context) => toggleMarkdownMarker(context.view, '~~')),
    formatCommand('inline-code', '行内代码', Code2, 40, undefined,
      (context) => toggleMarkdownMarker(context.view, '`')),
    formatCommand('paragraph', '正文', Pilcrow, 50, undefined,
      (context) => setLinePrefix(context.view, '')),
    formatCommand('heading-1', '一级标题', Heading1, 60, undefined,
      (context) => setLinePrefix(context.view, '# ')),
    formatCommand('heading-2', '二级标题', Heading2, 70, undefined,
      (context) => setLinePrefix(context.view, '## ')),
    formatCommand('heading-3', '三级标题', Heading3, 80, undefined,
      (context) => setLinePrefix(context.view, '### ')),
    formatCommand('quote', '引用', Quote, 90, undefined,
      (context) => setLinePrefix(context.view, '> ')),
    formatCommand('bullet-list', '无序列表', List, 100, undefined,
      (context) => setLinePrefix(context.view, '- ')),
    formatCommand('numbered-list', '有序列表', ListOrdered, 110, undefined,
      (context) => setLinePrefix(context.view, '1. ')),
    formatCommand('task-list', '任务列表', CheckSquare, 120, undefined,
      (context) => setLinePrefix(context.view, '- [ ] ')),
    {
      id: 'core:cut',
      name: '剪切',
      section: 'clipboard',
      order: 10,
      icon: Scissors,
      shortcut: 'Ctrl+X',
      check: hasSelection,
      run: cutSelection,
    },
    {
      id: 'core:copy',
      name: '复制',
      section: 'clipboard',
      order: 20,
      icon: Copy,
      shortcut: 'Ctrl+C',
      check: hasSelection,
      run: copySelection,
    },
    {
      id: 'core:copy-plain-text', name: '复制预览文本',
      section: 'clipboard', order: 21, icon: Copy, check: hasSelection,
      run: async context => {
        const text = markdownPlainText(context.selection.text)
        const clipboard = getClipboard(context.view)
        if (clipboard?.writeText) await clipboard.writeText(text)
        else {
          const doc = context.view.dom.ownerDocument
          const input = doc.createElement('textarea')
          input.value = text
          input.style.cssText = 'position:fixed;opacity:0;pointer-events:none'
          doc.body.append(input)
          try {
            input.select()
            if (!doc.execCommand('copy')) throw new Error('无法写入剪贴板')
          } finally { input.remove(); context.view.focus() }
        }
      },
    },
    {
      id: 'core:paste',
      name: '粘贴',
      section: 'clipboard',
      order: 30,
      icon: ClipboardPaste,
      shortcut: 'Ctrl+V',
      check: (context) => Boolean(getClipboard(context.view)?.readText),
      run: pasteSelection,
    },
    {
      id: 'core:select-all',
      name: '全选',
      section: 'clipboard',
      order: 40,
      icon: TextSelect,
      shortcut: 'Ctrl+A',
      run: ({ view }) => {
        view.dispatch({
          selection: EditorSelection.single(0, view.state.doc.length),
          scrollIntoView: true,
          userEvent: 'select',
        })
        view.focus()
      },
    },
  ]
}

function insertCommand(
  id: string,
  name: string,
  icon: IconNode,
  order: number,
  run: MarkdownEditorContextMenuCommand['run'],
): MarkdownEditorContextMenuCommand {
  return { id: `core:insert-${id}`, name, icon, order, section: 'insert', run }
}

function formatCommand(
  id: string,
  name: string,
  icon: IconNode,
  order: number,
  shortcut: string | undefined,
  run: MarkdownEditorContextMenuCommand['run'],
): MarkdownEditorContextMenuCommand {
  return {
    id: `core:format-${id}`,
    name,
    icon,
    order,
    shortcut,
    section: 'format',
    run,
  }
}

function wrapSelection(view: EditorView, before: string, after: string): void {
  view.dispatch(view.state.changeByRange((range) => {
    const selected = view.state.sliceDoc(range.from, range.to)
    const insert = `${before}${selected}${after}`
    return {
      changes: { from: range.from, to: range.to, insert },
      range: selected
        ? EditorSelection.range(
          range.from + before.length,
          range.from + before.length + selected.length,
        )
        : EditorSelection.cursor(range.from + before.length),
    }
  }), { scrollIntoView: true, userEvent: 'input' })
  view.focus()
}

function insertBlock(view: EditorView, block: string, cursorOffset?: number): void {
  const range = view.state.selection.main
  const selected = view.state.sliceDoc(range.from, range.to)
  const content = selected && block === '```\n\n```'
    ? `\`\`\`\n${selected}\n\`\`\``
    : block
  const leading = range.from > 0 && view.state.sliceDoc(range.from - 1, range.from) !== '\n'
    ? '\n'
    : ''
  const trailing = range.to < view.state.doc.length &&
      view.state.sliceDoc(range.to, range.to + 1) !== '\n'
    ? '\n'
    : ''
  const insert = `${leading}${content}${trailing}`
  view.dispatch({
    changes: { from: range.from, to: range.to, insert },
    selection: {
      anchor: range.from + leading.length + (selected
        ? content.length
        : Math.min(cursorOffset ?? content.length, content.length)),
    },
    scrollIntoView: true,
    userEvent: 'input',
  })
  view.focus()
}

function toggleMarkdownMarker(view: EditorView, marker: string): void {
  view.dispatch(view.state.update(toggleMarker(view.state, marker), {
    scrollIntoView: true,
    userEvent: 'input.toggleMarker',
  }))
  view.focus()
}

function setLinePrefix(view: EditorView, prefix: string): void {
  const changes: Array<{ from: number; to: number; insert: string }> = []
  const visited = new Set<number>()
  for (const range of view.state.selection.ranges) {
    const first = view.state.doc.lineAt(range.from).number
    const last = view.state.doc.lineAt(Math.max(range.from, range.to - 1)).number
    for (let number = first; number <= last; number++) {
      const line = view.state.doc.line(number)
      if (visited.has(line.from)) continue
      visited.add(line.from)
      const change = linePrefixChange(line.text, prefix)
      changes.push({
        from: line.from + change.from,
        to: line.from + change.to,
        insert: change.insert,
      })
    }
  }
  view.dispatch({ changes, scrollIntoView: true, userEvent: 'input' })
  view.focus()
}

function hasSelection(context: MarkdownEditorContextMenuContext): boolean {
  return context.selection.from !== context.selection.to
}

async function copySelection(
  context: MarkdownEditorContextMenuContext,
): Promise<void> {
  if (!context.selection.text) return
  const clipboard = getClipboard(context.view)
  if (clipboard?.writeText) {
    await clipboard.writeText(context.view.state.readOnly
      ? markdownPlainText(context.selection.text) : context.selection.text)
  } else {
    context.view.focus()
    context.view.dom.ownerDocument.execCommand('copy')
  }
}

async function cutSelection(
  context: MarkdownEditorContextMenuContext,
): Promise<void> {
  if (!context.selection.text) return
  await copySelection(context)
  context.view.dispatch({
    changes: {
      from: context.selection.from,
      to: context.selection.to,
    },
    selection: { anchor: context.selection.from },
    scrollIntoView: true,
    userEvent: 'delete.cut',
  })
  context.view.focus()
}

async function pasteSelection(
  context: MarkdownEditorContextMenuContext,
): Promise<void> {
  const clipboard = getClipboard(context.view)
  if (!clipboard?.readText) return
  const text = await clipboard.readText()
  context.view.dispatch(
    context.view.state.replaceSelection(text),
    { scrollIntoView: true, userEvent: 'input.paste' },
  )
  context.view.focus()
}

function getClipboard(view: EditorView): Clipboard | null {
  return view.dom.ownerDocument.defaultView?.navigator.clipboard ?? null
}
