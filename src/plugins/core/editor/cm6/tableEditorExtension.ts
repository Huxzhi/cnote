import { syntaxTree } from '@codemirror/language'
import type { SyntaxNode } from '@lezer/common'
import {
  RangeSetBuilder,
  StateEffect,
  StateField,
  type EditorState,
} from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
} from '@codemirror/view'
import { redo, undo } from '@codemirror/commands'
import {
  ArrowUpDown,
  Code2,
  createElement as createLucideElement,
  GripVertical,
  Plus,
  Trash2,
  type IconNode,
} from 'lucide'
import {
  addTableColumn,
  addTableRow,
  moveTableColumn,
  moveTableRow,
  parseMarkdownTable,
  pasteTableCells,
  removeTableColumn,
  removeTableRow,
  serializeMarkdownTable,
  setTableCell,
  sortTableRows,
  type MarkdownTableModel,
  type TableAlignment,
} from './tableModel.ts'

interface LocatedTable {
  from: number
  to: number
  source: string
  model: MarkdownTableModel
}

interface FocusTarget {
  row: number
  column: number
  select?: boolean
}

interface TableEditorState {
  decorations: DecorationSet
  revealedFrom: number | null
}

const revealTableSource = StateEffect.define<number>({
  map: (from, changes) => changes.mapPos(from),
})

class MarkdownTableWidget extends WidgetType {
  readonly from: number
  readonly source: string
  readonly model: MarkdownTableModel
  readonly previewOnly: boolean

  constructor(
    from: number,
    source: string,
    model: MarkdownTableModel,
    previewOnly: boolean,
  ) {
    super()
    this.from = from
    this.source = source
    this.model = model
    this.previewOnly = previewOnly
  }

  eq(other: MarkdownTableWidget): boolean {
    return other.from === this.from &&
      other.source === this.source &&
      other.previewOnly === this.previewOnly
  }

  toDOM(view: EditorView): HTMLElement {
    return renderTableWidget(view, this.from, this.model, this.previewOnly)
  }

  updateDOM(
    dom: HTMLElement,
    _view: EditorView,
    previous: this,
  ): boolean {
    if (
      this.previewOnly || previous.previewOnly ||
      previous.model.header.length !== this.model.header.length ||
      previous.model.rows.length !== this.model.rows.length
    ) return false
    dom.dataset.tableFrom = String(this.from)
    const values = [this.model.header, ...this.model.rows]
    const inputs = dom.querySelectorAll<HTMLInputElement>(
      '.cm-table-editor__input',
    )
    if (inputs.length !== values.length * this.model.header.length)
      return false
    inputs.forEach((input) => {
      const row = Number(input.dataset.row)
      const column = Number(input.dataset.column)
      const value = values[row]?.[column] ?? ''
      // Keep the browser-owned value while the user is typing. Replacing it
      // during a CM transaction would reset selection and interrupt IME.
      if (
        input !== input.ownerDocument.activeElement &&
        input.value !== value
      ) input.value = value
      applyAlignment(input.closest('th, td'), this.model.alignments[column])
    })
    return true
  }

  ignoreEvent(): boolean {
    return true
  }
}

export function createTableEditorExtension(previewOnly = false) {
  return StateField.define<TableEditorState>({
    create(state) {
      return {
        decorations: buildTableDecorations(state, previewOnly, null),
        revealedFrom: null,
      }
    },
    update(current, transaction) {
      let revealedFrom = current.revealedFrom
      if (transaction.docChanged && revealedFrom !== null)
        revealedFrom = transaction.changes.mapPos(revealedFrom)
      for (const effect of transaction.effects) {
        if (effect.is(revealTableSource)) revealedFrom = effect.value
      }
      if (
        !previewOnly && revealedFrom !== null &&
        !selectionIsInTable(transaction.state, revealedFrom)
      ) revealedFrom = null
      const shouldRebuild = transaction.docChanged ||
        transaction.selection !== undefined ||
        transaction.effects.some((effect) => effect.is(revealTableSource))
      return {
        revealedFrom,
        decorations: shouldRebuild
          ? buildTableDecorations(
            transaction.state,
            previewOnly,
            revealedFrom,
          )
          : current.decorations.map(transaction.changes),
      }
    },
    provide: (field) => EditorView.decorations.from(
      field,
      (value) => value.decorations,
    ),
  })
}

function buildTableDecorations(
  state: EditorState,
  previewOnly: boolean,
  revealedFrom: number | null,
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name !== 'Table') return
      if (
        !previewOnly && revealedFrom !== null &&
        node.from <= revealedFrom && revealedFrom <= node.to
      ) return false
      const source = state.doc.sliceString(node.from, node.to)
      const model = parseMarkdownTable(source)
      if (!model) return false
      builder.add(
        node.from,
        Math.min(node.to + 1, state.doc.length),
        Decoration.replace({
          block: true,
          widget: new MarkdownTableWidget(
            node.from,
            source,
            model,
            previewOnly,
          ),
        }),
      )
      return false
    },
  })
  return builder.finish()
}

function renderTableWidget(
  view: EditorView,
  tableFrom: number,
  model: MarkdownTableModel,
  previewOnly: boolean,
): HTMLElement {
  const wrapper = document.createElement('div')
  wrapper.className = previewOnly
    ? 'cm-table-widget-wrapper cm-table-editor cm-table-editor--preview'
    : 'cm-table-widget-wrapper cm-table-editor'
  wrapper.dataset.tableFrom = String(tableFrom)

  const scroller = document.createElement('div')
  scroller.className = 'cm-table-editor__scroller'
  const table = document.createElement('table')
  table.className = 'cm-table-widget'
  table.setAttribute('role', 'grid')

  const head = table.createTHead()
  const headerRow = head.insertRow()
  if (!previewOnly)
    headerRow.appendChild(createCornerCell(view, tableFrom))
  model.header.forEach((value, column) => {
    const cell = document.createElement('th')
    cell.scope = 'col'
    cell.dataset.tableColumn = String(column)
    applyAlignment(cell, model.alignments[column])
    if (previewOnly) {
      cell.textContent = value
    } else {
      cell.append(
        createCellInput(view, wrapper, value, 0, column, true),
        createColumnTools(
          view,
          wrapper,
          column,
          model.header.length <= 1,
        ),
      )
      attachColumnDropTarget(view, wrapper, cell, column)
    }
    headerRow.appendChild(cell)
  })
  if (!previewOnly) {
    const action = document.createElement('th')
    action.className =
      'cm-table-editor__action-cell cm-table-editor__action-cell--trailing'
    action.appendChild(createActionButton(Plus, '添加列', () => {
      changeTable(view, wrapper, (current) => addTableColumn(current), {
        row: 0,
        column: model.header.length,
        select: true,
      })
    }))
    headerRow.appendChild(action)
  }

  const body = table.createTBody()
  model.rows.forEach((row, rowIndex) => {
    const tableRow = body.insertRow()
    if (!previewOnly) {
      const action = tableRow.insertCell()
      action.className =
        'cm-table-editor__action-cell cm-table-editor__action-cell--leading'
      action.appendChild(
        createDragHandle(wrapper, 'row', rowIndex, `移动第 ${rowIndex + 1} 行`),
      )
      attachRowDropTarget(view, wrapper, tableRow, rowIndex)
    }
    row.forEach((value, column) => {
      const cell = tableRow.insertCell()
      cell.dataset.tableColumn = String(column)
      applyAlignment(cell, model.alignments[column])
      if (previewOnly) cell.textContent = value
      else cell.appendChild(
        createCellInput(view, wrapper, value, rowIndex + 1, column, false),
      )
    })
    if (!previewOnly) {
      const trailing = tableRow.insertCell()
      trailing.className =
        'cm-table-editor__action-cell cm-table-editor__action-cell--trailing'
      trailing.appendChild(createActionButton(Trash2, '删除行', () => {
        const targetRow = Math.max(0, rowIndex)
        changeTable(
          view,
          wrapper,
          (current) => removeTableRow(current, rowIndex),
          currentFocusAfterRowRemoval(model, targetRow),
        )
      }))
    }
  })

  scroller.appendChild(table)
  wrapper.appendChild(scroller)
  if (!previewOnly) {
    wrapper.appendChild(createActionButton(Plus, '添加行', () => {
      changeTable(view, wrapper, (current) => addTableRow(current), {
        row: model.rows.length + 1,
        column: 0,
        select: true,
      })
    }, 'cm-table-editor__add-row'))
  }
  return wrapper
}

function createCornerCell(
  view: EditorView,
  tableFrom: number,
): HTMLTableCellElement {
  const cell = document.createElement('th')
  cell.className =
    'cm-table-editor__action-cell cm-table-editor__action-cell--leading'
  cell.appendChild(createActionButton(Code2, '编辑 Markdown 源码', () => {
    view.dispatch({
      selection: { anchor: tableFrom },
      effects: revealTableSource.of(tableFrom),
      scrollIntoView: true,
      userEvent: 'select.table-source',
    })
    view.focus()
  }, 'cm-table-editor__tool cm-table-editor__source-toggle'))
  return cell
}

function createCellInput(
  view: EditorView,
  wrapper: HTMLElement,
  value: string,
  row: number,
  column: number,
  header: boolean,
): HTMLInputElement {
  const input = document.createElement('input')
  input.type = 'text'
  input.className = 'cm-table-editor__input'
  input.value = value
  input.dataset.row = String(row)
  input.dataset.column = String(column)
  input.spellcheck = true
  input.setAttribute(
    'aria-label',
    `${header ? '表头' : `第 ${row} 行`}第 ${column + 1} 列`,
  )
  let composing = false
  input.addEventListener('compositionstart', () => {
    composing = true
  })
  input.addEventListener('compositionend', () => {
    composing = false
    updateCellFromInput(view, wrapper, input, row, column)
  })
  input.addEventListener('input', () => {
    if (!composing)
      updateCellFromInput(view, wrapper, input, row, column)
  })
  input.addEventListener('paste', (event) => {
    const text = event.clipboardData?.getData('text/plain') ?? ''
    if (!text.includes('\t') && !/[\r\n]/.test(text)) return
    event.preventDefault()
    const lines = text.replace(/\r\n?/g, '\n').split('\n')
    if (lines.length > 1 && lines.at(-1) === '') lines.pop()
    const width = Math.max(...lines.map((line) => line.split('\t').length))
    changeTable(
      view,
      wrapper,
      (current) => pasteTableCells(current, row, column, text),
      {
        row: row + lines.length - 1,
        column: column + width - 1,
        select: true,
      },
    )
  })
  input.addEventListener('keydown', (event) => {
    if (handleHistoryKey(event, view, wrapper, input, row, column)) return
    if (event.key !== 'Tab' && event.key !== 'Enter') return
    event.preventDefault()
    moveCellFocus(
      view,
      wrapper,
      row,
      column,
      event.key === 'Tab' && event.shiftKey ? -1 : 1,
    )
  })
  return input
}

function updateCellFromInput(
  view: EditorView,
  wrapper: HTMLElement,
  input: HTMLInputElement,
  row: number,
  column: number,
): void {
  changeTable(
    view,
    wrapper,
    (current) => setTableCell(current, row, column, input.value),
  )
}

function createColumnTools(
  view: EditorView,
  wrapper: HTMLElement,
  column: number,
  disabled: boolean,
): HTMLDivElement {
  const tools = document.createElement('div')
  tools.className = 'cm-table-editor__column-tools'
  const drag = createDragHandle(
    wrapper,
    'column',
    column,
    `移动第 ${column + 1} 列`,
  )
  const sort = createActionButton(
    ArrowUpDown,
    `切换第 ${column + 1} 列排序`,
    () => {
      changeTable(view, wrapper, (current) => {
        const ascending = sortTableRows(current, column, 'asc')
        const alreadyAscending = rowsEqual(current.rows, ascending.rows)
        return alreadyAscending
          ? sortTableRows(current, column, 'desc')
          : ascending
      }, { row: 0, column })
    },
    'cm-table-editor__tool',
  )
  const remove = createActionButton(Trash2, `删除第 ${column + 1} 列`, () => {
    changeTable(
      view,
      wrapper,
      (current) => removeTableColumn(current, column),
      { row: 0, column: Math.max(0, column - 1) },
    )
  }, 'cm-table-editor__tool')
  remove.disabled = disabled
  tools.append(drag, sort, remove)
  return tools
}

type TableDragKind = 'row' | 'column'

function createDragHandle(
  wrapper: HTMLElement,
  kind: TableDragKind,
  index: number,
  label: string,
): HTMLButtonElement {
  const handle = createActionButton(
    GripVertical,
    label,
    () => undefined,
    'cm-table-editor__tool cm-table-editor__drag-handle',
  )
  attachPointerDrag(handle, wrapper, kind, index)
  handle.addEventListener('click', (event) => event.stopPropagation())
  return handle
}

function attachRowDropTarget(
  view: EditorView,
  wrapper: HTMLElement,
  row: HTMLTableRowElement,
  rowIndex: number,
): void {
  attachDropTarget(
    wrapper,
    row,
    'row',
    (after) => {
      const from = readDragIndex(wrapper, 'row')
      const current = locateTable(view.state, wrapper)
      if (from === null || !current) return
      const to = destinationIndex(from, rowIndex, after, current.model.rows.length)
      changeTable(view, wrapper, (model) => moveTableRow(model, from, to), {
        row: to + 1,
        column: 0,
      })
    },
  )
}

function attachColumnDropTarget(
  view: EditorView,
  wrapper: HTMLElement,
  cell: HTMLTableCellElement,
  column: number,
): void {
  attachDropTarget(
    wrapper,
    cell,
    'column',
    (after) => {
      const from = readDragIndex(wrapper, 'column')
      const current = locateTable(view.state, wrapper)
      if (from === null || !current) return
      const to = destinationIndex(
        from,
        column,
        after,
        current.model.header.length,
      )
      changeTable(view, wrapper, (model) => moveTableColumn(model, from, to), {
        row: 0,
        column: to,
      })
    },
  )
}

function attachDropTarget(
  wrapper: HTMLElement,
  target: HTMLElement,
  kind: TableDragKind,
  onDrop: (after: boolean) => void,
): void {
  target.dataset.tableDropKind = kind
  target.addEventListener('cnote-table-pointer-drop', ((event: CustomEvent<{
    after: boolean
  }>) => {
    onDrop(event.detail.after)
    clearTableDrag(wrapper)
  }) as EventListener)
}

function attachPointerDrag(
  handle: HTMLElement,
  wrapper: HTMLElement,
  kind: TableDragKind,
  index: number,
): void {
  handle.addEventListener('pointerdown', (startEvent) => {
    if (startEvent.button !== 0) return
    startEvent.preventDefault()
    const ownerDocument = handle.ownerDocument
    const pointerId = startEvent.pointerId
    const startX = startEvent.clientX
    const startY = startEvent.clientY
    let dragging = false
    let target: HTMLElement | null = null

    const finish = (event: PointerEvent, drop: boolean) => {
      if (event.pointerId !== pointerId) return
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', cancel)
      if (handle.hasPointerCapture(pointerId))
        handle.releasePointerCapture(pointerId)
      if (drop && dragging && target) {
        target.dispatchEvent(new CustomEvent('cnote-table-pointer-drop', {
          detail: { after: target.dataset.dropPosition === 'after' },
        }))
      } else {
        clearTableDrag(wrapper)
      }
    }
    const move = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return
      if (!dragging && Math.hypot(
        event.clientX - startX,
        event.clientY - startY,
      ) < 5) return
      if (!dragging) {
        dragging = true
        beginTableDrag(wrapper, kind, index)
        markDragSource(wrapper, kind, index)
      }
      event.preventDefault()
      if (target) delete target.dataset.dropPosition
      const candidate = ownerDocument.elementFromPoint(
        event.clientX,
        event.clientY,
      )?.closest<HTMLElement>(`[data-table-drop-kind="${kind}"]`)
      target = candidate && wrapper.contains(candidate) ? candidate : null
      if (!target) return
      const rect = target.getBoundingClientRect()
      const after = kind === 'row'
        ? event.clientY >= rect.top + rect.height / 2
        : event.clientX >= rect.left + rect.width / 2
      target.dataset.dropPosition = after ? 'after' : 'before'
    }
    const up = (event: PointerEvent) => finish(event, true)
    const cancel = (event: PointerEvent) => finish(event, false)
    handle.setPointerCapture(pointerId)
    handle.addEventListener('pointermove', move, { passive: false })
    handle.addEventListener('pointerup', up, { once: true })
    handle.addEventListener('pointercancel', cancel, { once: true })
  })
}

function readDragIndex(
  wrapper: HTMLElement,
  kind: TableDragKind,
): number | null {
  if (wrapper.dataset.dragKind !== kind) return null
  const index = Number(wrapper.dataset.dragIndex)
  return Number.isInteger(index) ? index : null
}

function clearTableDrag(wrapper: HTMLElement): void {
  delete wrapper.dataset.dragKind
  delete wrapper.dataset.dragIndex
  wrapper.classList.remove('cm-table-editor--dragging')
  wrapper.querySelectorAll<HTMLElement>('.cm-table-editor__drag-source')
    .forEach((source) => source.classList.remove(
      'cm-table-editor__drag-source',
    ))
  wrapper.querySelectorAll<HTMLElement>('[data-drop-position]').forEach((target) =>
    delete target.dataset.dropPosition)
}

function beginTableDrag(
  wrapper: HTMLElement,
  kind: TableDragKind,
  index: number,
): void {
  wrapper.dataset.dragKind = kind
  wrapper.dataset.dragIndex = String(index)
  wrapper.classList.add('cm-table-editor--dragging')
}

function markDragSource(
  wrapper: HTMLElement,
  kind: TableDragKind,
  index: number,
): void {
  const selector = kind === 'row'
    ? `.cm-table-widget tbody tr:nth-child(${index + 1})`
    : `[data-table-column="${index}"]`
  wrapper.querySelectorAll<HTMLElement>(selector).forEach((source) =>
    source.classList.add('cm-table-editor__drag-source'))
}

function destinationIndex(
  from: number,
  target: number,
  after: boolean,
  length: number,
): number {
  const insertion = target + (after ? 1 : 0)
  return Math.max(
    0,
    Math.min(length - 1, insertion - (from < insertion ? 1 : 0)),
  )
}

function rowsEqual(left: readonly string[][], right: readonly string[][]): boolean {
  return left.length === right.length && left.every((row, index) =>
    row.length === right[index]?.length &&
    row.every((value, column) => value === right[index]?.[column]))
}

function createActionButton(
  icon: IconNode,
  label: string,
  onClick: () => void,
  className = 'cm-table-editor__action',
): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = className
  button.title = label
  button.setAttribute('aria-label', label)
  button.appendChild(createLucideElement(icon))
  button.addEventListener('click', (event) => {
    event.preventDefault()
    onClick()
  })
  return button
}

function moveCellFocus(
  view: EditorView,
  wrapper: HTMLElement,
  row: number,
  column: number,
  direction: -1 | 1,
): void {
  const located = locateTable(view.state, wrapper)
  if (!located) return
  const columns = located.model.header.length
  const rows = located.model.rows.length + 1
  const index = row * columns + column + direction
  if (index < 0) {
    focusCell(wrapper, { row: 0, column: 0 })
    return
  }
  if (index < rows * columns) {
    focusCell(wrapper, {
      row: Math.floor(index / columns),
      column: index % columns,
      select: true,
    })
    return
  }
  changeTable(view, wrapper, (current) => addTableRow(current), {
    row: rows,
    column: 0,
    select: true,
  })
}

function handleHistoryKey(
  event: KeyboardEvent,
  view: EditorView,
  wrapper: HTMLElement,
  input: HTMLInputElement,
  row: number,
  column: number,
): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return false
  const key = event.key.toLocaleLowerCase()
  const command = key === 'z'
    ? event.shiftKey ? redo : undo
    : key === 'y'
      ? redo
      : null
  if (!command) return false
  event.preventDefault()
  const tableFrom = locateTable(view.state, wrapper)?.from
  const selectionStart = input.selectionStart ?? input.value.length
  const selectionEnd = input.selectionEnd ?? selectionStart
  if (!command(view)) return true
  queueMicrotask(() => {
    if (tableFrom === undefined) {
      view.focus()
      return
    }
    const nextWrapper = findTableWrapper(view, tableFrom)
    if (!nextWrapper) {
      view.focus()
      return
    }
    const located = locateTable(view.state, nextWrapper)
    let target = nextWrapper.querySelector<HTMLInputElement>(
      `.cm-table-editor__input[data-row="${row}"]` +
        `[data-column="${column}"]`,
    )
    if (!target) {
      const inputs = nextWrapper.querySelectorAll<HTMLInputElement>(
        '.cm-table-editor__input',
      )
      target = inputs.item(inputs.length - 1) || null
    }
    if (!target || !located) {
      view.focus()
      return
    }
    const targetRow = Number(target.dataset.row)
    const targetColumn = Number(target.dataset.column)
    const values = [located.model.header, ...located.model.rows]
    target.value = values[targetRow]?.[targetColumn] ?? ''
    target.focus()
    target.setSelectionRange(
      Math.min(selectionStart, target.value.length),
      Math.min(selectionEnd, target.value.length),
    )
  })
  return true
}

function changeTable(
  view: EditorView,
  wrapper: HTMLElement,
  update: (model: MarkdownTableModel) => MarkdownTableModel,
  focus?: FocusTarget,
): void {
  const current = locateTable(view.state, wrapper)
  if (!current) return
  const insert = serializeMarkdownTable(update(current.model))
  if (insert === current.source) {
    if (focus) focusCell(wrapper, focus)
    return
  }
  view.dispatch({
    changes: { from: current.from, to: current.to, insert },
    userEvent: 'input.table',
  })
  if (focus) {
    queueMicrotask(() => {
      const next = findTableWrapper(view, current.from) ?? wrapper
      focusCell(next, focus)
    })
  }
}

function locateTable(
  state: EditorState,
  wrapper: HTMLElement,
): LocatedTable | null {
  const hint = Number(wrapper.dataset.tableFrom)
  if (!Number.isInteger(hint)) return null
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(
    Math.min(hint + 1, state.doc.length),
    1,
  )
  while (node && node.name !== 'Table') node = node.parent
  if (!node || node.name !== 'Table') return null
  const source = state.doc.sliceString(node.from, node.to)
  const model = parseMarkdownTable(source)
  return model ? { from: node.from, to: node.to, source, model } : null
}

function selectionIsInTable(state: EditorState, hint: number): boolean {
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(
    Math.min(hint + 1, state.doc.length),
    1,
  )
  while (node && node.name !== 'Table') node = node.parent
  if (!node || node.name !== 'Table') return false
  const head = state.selection.main.head
  return node.from <= head && head <= node.to
}

function findTableWrapper(
  view: EditorView,
  tableFrom: number,
): HTMLElement | null {
  return view.dom.querySelector<HTMLElement>(
    `.cm-table-editor[data-table-from="${tableFrom}"]`,
  )
}

function focusCell(wrapper: HTMLElement, target: FocusTarget): void {
  const input = wrapper.querySelector<HTMLInputElement>(
    `.cm-table-editor__input[data-row="${target.row}"]` +
      `[data-column="${target.column}"]`,
  )
  input?.focus()
  if (target.select) input?.select()
}

function currentFocusAfterRowRemoval(
  model: MarkdownTableModel,
  rowIndex: number,
): FocusTarget {
  if (model.rows.length <= 1) return { row: 0, column: 0 }
  return {
    row: Math.min(rowIndex + 1, model.rows.length - 1),
    column: 0,
  }
}

function applyAlignment(
  element: Element | null,
  alignment: TableAlignment,
): void {
  if (!(element instanceof HTMLElement)) return
  if (alignment) element.dataset.alignment = alignment
  else delete element.dataset.alignment
}
