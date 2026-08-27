import assert from 'node:assert/strict'
import { test } from 'node:test'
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
} from '../src/plugins/core/editor/cm6/tableModel.ts'

test('Markdown table model handles optional pipes, empty cells and alignment', () => {
  const model = parseMarkdownTable(
    'Name | Empty | Amount\n:--- | --- | ---:\nA |  | 10',
  )
  assert.deepEqual(model, {
    header: ['Name', 'Empty', 'Amount'],
    alignments: ['left', null, 'right'],
    rows: [['A', '', '10']],
  })
})

test('Markdown table model keeps pipes inside escapes and code spans', () => {
  const model = parseMarkdownTable(
    '| Name | Code |\n| --- | --- |\n| A\\|B | `x|y` |',
  )
  assert.deepEqual(model?.rows, [['A|B', '`x|y`']])
  assert.match(serializeMarkdownTable(model!), /A\\\|B/)
})

test('table operations edit cells and add or remove rows and columns', () => {
  const source = '| A | B |\n| --- | --- |\n| 1 | 2 |'
  let model = parseMarkdownTable(source)!
  model = setTableCell(model, 1, 1, 'changed')
  model = addTableRow(model)
  model = addTableColumn(model, 0)
  assert.deepEqual(model.header, ['A', '', 'B'])
  assert.deepEqual(model.rows, [
    ['1', '', 'changed'],
    ['', '', ''],
  ])
  model = removeTableRow(model, 0)
  model = removeTableColumn(model, 1)
  assert.deepEqual(model.header, ['A', 'B'])
  assert.deepEqual(model.rows, [['', '']])
  assert.equal(
    serializeMarkdownTable(model),
    '| A   | B   |\n| --- | --- |\n|     |     |',
  )
})

test('invalid delimiter rows are not treated as editable tables', () => {
  assert.equal(parseMarkdownTable('| A |\n| no |'), null)
  assert.equal(parseMarkdownTable('only one line'), null)
})

test('rows and columns move without separating alignment or cell data', () => {
  const source = [
    '| Name | Count | State |',
    '| :--- | ---: | :---: |',
    '| Alpha | 2 | Open |',
    '| Beta | 10 | Done |',
  ].join('\n')
  let model = moveTableRow(parseMarkdownTable(source)!, 1, 0)
  model = moveTableColumn(model, 2, 0)
  assert.deepEqual(model.header, ['State', 'Name', 'Count'])
  assert.deepEqual(model.alignments, ['center', 'left', 'right'])
  assert.deepEqual(model.rows, [
    ['Done', 'Beta', '10'],
    ['Open', 'Alpha', '2'],
  ])
})

test('row sorting is stable, numeric-aware and leaves empty values last', () => {
  const model = parseMarkdownTable([
    '| Name | Count |',
    '| --- | ---: |',
    '| Empty | |',
    '| Ten | 10 |',
    '| Two A | 2 |',
    '| Two B | 2 |',
  ].join('\n'))!
  assert.deepEqual(
    sortTableRows(model, 1, 'asc').rows.map((row) => row[0]),
    ['Two A', 'Two B', 'Ten', 'Empty'],
  )
  assert.deepEqual(
    sortTableRows(model, 1, 'desc').rows.map((row) => row[0]),
    ['Ten', 'Two A', 'Two B', 'Empty'],
  )
})

test('matrix paste grows the table and can start from the header', () => {
  const model = parseMarkdownTable('| A |\n| --- |\n| old |')!
  const pasted = pasteTableCells(model, 0, 0, 'Name\tState\r\nAlpha\tOpen\r\n')
  assert.deepEqual(pasted.header, ['Name', 'State'])
  assert.deepEqual(pasted.rows, [['Alpha', 'Open']])

  const extended = pasteTableCells(pasted, 2, 1, 'Done\t3\nTodo\t4')
  assert.deepEqual(extended.header, ['Name', 'State', ''])
  assert.deepEqual(extended.rows, [
    ['Alpha', 'Open', ''],
    ['', 'Done', '3'],
    ['', 'Todo', '4'],
  ])
})
