export type TableAlignment = 'left' | 'center' | 'right' | null

export interface MarkdownTableModel {
  header: string[]
  alignments: TableAlignment[]
  rows: string[][]
}

export type TableSortDirection = 'asc' | 'desc'

export function parseMarkdownTable(source: string): MarkdownTableModel | null {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  if (lines.length < 2) return null
  const header = parseTableRow(lines[0])
  const delimiter = parseTableRow(lines[1])
  if (header.length === 0 || delimiter.length === 0) return null
  const alignments = delimiter.map(parseAlignment)
  if (alignments.some((alignment) => alignment === undefined)) return null
  const rows = lines.slice(2)
    .filter((line) => line.trim() !== '')
    .map(parseTableRow)
  const columnCount = Math.max(
    header.length,
    delimiter.length,
    ...rows.map((row) => row.length),
  )
  if (columnCount === 0) return null
  return {
    header: normalizeRow(header, columnCount),
    alignments: normalizeAlignments(
      alignments as TableAlignment[],
      columnCount,
    ),
    rows: rows.map((row) => normalizeRow(row, columnCount)),
  }
}

export function serializeMarkdownTable(model: MarkdownTableModel): string {
  const columnCount = Math.max(
    1,
    model.header.length,
    model.alignments.length,
    ...model.rows.map((row) => row.length),
  )
  const header = normalizeRow(model.header, columnCount)
  const rows = model.rows.map((row) => normalizeRow(row, columnCount))
  const alignments = normalizeAlignments(model.alignments, columnCount)
  const encodedRows = [header, ...rows].map((row) =>
    row.map(encodeTableCell))
  const widths = Array.from({ length: columnCount }, (_, column) =>
    Math.max(
      3,
      alignmentMarker(alignments[column]).length,
      ...encodedRows.map((row) => row[column].length),
    ))
  const formatRow = (row: readonly string[]) =>
    `| ${row.map((cell, column) =>
      padCell(cell, widths[column], alignments[column])).join(' | ')} |`
  const delimiter = alignments.map((alignment, column) =>
    padDelimiter(alignmentMarker(alignment), widths[column]))
  return [
    formatRow(encodedRows[0]),
    `| ${delimiter.join(' | ')} |`,
    ...encodedRows.slice(1).map(formatRow),
  ].join('\n')
}

export function setTableCell(
  model: MarkdownTableModel,
  row: number,
  column: number,
  value: string,
): MarkdownTableModel {
  const next = cloneTable(model)
  const target = row === 0 ? next.header : next.rows[row - 1]
  if (!target || column < 0 || column >= target.length) return next
  target[column] = normalizeCellValue(value)
  return next
}

export function addTableRow(
  model: MarkdownTableModel,
  after = model.rows.length - 1,
): MarkdownTableModel {
  const next = cloneTable(model)
  const index = Math.max(0, Math.min(next.rows.length, after + 1))
  next.rows.splice(index, 0, Array(next.header.length).fill(''))
  return next
}

export function removeTableRow(
  model: MarkdownTableModel,
  row: number,
): MarkdownTableModel {
  const next = cloneTable(model)
  if (row >= 0 && row < next.rows.length) next.rows.splice(row, 1)
  return next
}

export function addTableColumn(
  model: MarkdownTableModel,
  after = model.header.length - 1,
): MarkdownTableModel {
  const next = cloneTable(model)
  const index = Math.max(0, Math.min(next.header.length, after + 1))
  next.header.splice(index, 0, '')
  next.alignments.splice(index, 0, null)
  for (const row of next.rows) row.splice(index, 0, '')
  return next
}

export function removeTableColumn(
  model: MarkdownTableModel,
  column: number,
): MarkdownTableModel {
  const next = cloneTable(model)
  if (next.header.length <= 1 || column < 0 || column >= next.header.length)
    return next
  next.header.splice(column, 1)
  next.alignments.splice(column, 1)
  for (const row of next.rows) row.splice(column, 1)
  return next
}

export function moveTableRow(
  model: MarkdownTableModel,
  from: number,
  to: number,
): MarkdownTableModel {
  const next = cloneTable(model)
  if (
    from < 0 || from >= next.rows.length ||
    to < 0 || to >= next.rows.length ||
    from === to
  ) return next
  const [row] = next.rows.splice(from, 1)
  next.rows.splice(to, 0, row)
  return next
}

export function moveTableColumn(
  model: MarkdownTableModel,
  from: number,
  to: number,
): MarkdownTableModel {
  const next = cloneTable(model)
  if (
    from < 0 || from >= next.header.length ||
    to < 0 || to >= next.header.length ||
    from === to
  ) return next
  moveArrayItem(next.header, from, to)
  moveArrayItem(next.alignments, from, to)
  for (const row of next.rows) moveArrayItem(row, from, to)
  return next
}

export function sortTableRows(
  model: MarkdownTableModel,
  column: number,
  direction: TableSortDirection,
): MarkdownTableModel {
  const next = cloneTable(model)
  if (column < 0 || column >= next.header.length) return next
  const factor = direction === 'asc' ? 1 : -1
  next.rows = next.rows
    .map((row, index) => ({ row, index }))
    .sort((left, right) => {
      const leftValue = left.row[column]?.trim() ?? ''
      const rightValue = right.row[column]?.trim() ?? ''
      if (leftValue === '') return rightValue === '' ? left.index - right.index : 1
      if (rightValue === '') return -1
      const compared = tableCollator.compare(leftValue, rightValue)
      return compared === 0 ? left.index - right.index : compared * factor
    })
    .map(({ row }) => row)
  return next
}

export function pasteTableCells(
  model: MarkdownTableModel,
  startRow: number,
  startColumn: number,
  clipboardText: string,
): MarkdownTableModel {
  const matrix = parseClipboardMatrix(clipboardText)
  const next = cloneTable(model)
  if (
    matrix.length === 0 || startRow < 0 || startColumn < 0 ||
    startRow > next.rows.length + 1
  ) return next
  const requiredColumns = startColumn + Math.max(
    ...matrix.map((row) => row.length),
  )
  while (next.header.length < requiredColumns) {
    next.header.push('')
    next.alignments.push(null)
    for (const row of next.rows) row.push('')
  }
  const requiredBodyRows = Math.max(0, startRow + matrix.length - 1)
  while (next.rows.length < requiredBodyRows)
    next.rows.push(Array(next.header.length).fill(''))
  matrix.forEach((values, rowOffset) => {
    const rowIndex = startRow + rowOffset
    const target = rowIndex === 0 ? next.header : next.rows[rowIndex - 1]
    values.forEach((value, columnOffset) => {
      target[startColumn + columnOffset] = normalizeCellValue(value)
    })
  })
  return next
}

export function parseClipboardMatrix(value: string): string[][] {
  const normalized = value.replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  if (lines.length > 1 && lines.at(-1) === '') lines.pop()
  return lines.map((line) => line.split('\t'))
}

function parseTableRow(line: string): string[] {
  const delimiters = tableDelimiters(line)
  const first = delimiters[0]
  const last = delimiters.at(-1)
  const hasLeading = first !== undefined && line.slice(0, first).trim() === ''
  const hasTrailing = last !== undefined && line.slice(last + 1).trim() === ''
  const splitAt = delimiters.filter((_position, index) =>
    !(hasLeading && index === 0) &&
    !(hasTrailing && index === delimiters.length - 1))
  const cells: string[] = []
  let start = hasLeading ? first + 1 : 0
  for (const end of splitAt) {
    cells.push(decodeTableCell(line.slice(start, end).trim()))
    start = end + 1
  }
  const end = hasTrailing ? last : line.length
  cells.push(decodeTableCell(line.slice(start, end).trim()))
  return cells
}

function tableDelimiters(line: string): number[] {
  const values: number[] = []
  let codeFence = 0
  for (let index = 0; index < line.length;) {
    const character = line[index]
    if (character === '`' && !isEscaped(line, index)) {
      let end = index + 1
      while (line[end] === '`') end++
      const length = end - index
      if (codeFence === 0) codeFence = length
      else if (codeFence === length) codeFence = 0
      index = end
      continue
    }
    if (character === '|' && codeFence === 0 && !isEscaped(line, index))
      values.push(index)
    index++
  }
  return values
}

function isEscaped(value: string, index: number): boolean {
  let slashes = 0
  for (let cursor = index - 1; cursor >= 0 && value[cursor] === '\\'; cursor--)
    slashes++
  return slashes % 2 === 1
}

function parseAlignment(value: string): TableAlignment | undefined {
  const marker = value.trim()
  if (!/^:?-{3,}:?$/.test(marker)) return undefined
  const left = marker.startsWith(':')
  const right = marker.endsWith(':')
  if (left && right) return 'center'
  if (right) return 'right'
  if (left) return 'left'
  return null
}

function alignmentMarker(alignment: TableAlignment): string {
  if (alignment === 'center') return ':---:'
  if (alignment === 'right') return '---:'
  if (alignment === 'left') return ':---'
  return '---'
}

function padDelimiter(value: string, width: number): string {
  const left = value.startsWith(':')
  const right = value.endsWith(':')
  const colons = Number(left) + Number(right)
  return `${left ? ':' : ''}${'-'.repeat(Math.max(3, width - colons))}${right ? ':' : ''}`
}

function padCell(
  value: string,
  width: number,
  alignment: TableAlignment,
): string {
  const remaining = Math.max(0, width - value.length)
  if (alignment === 'right') return `${' '.repeat(remaining)}${value}`
  if (alignment === 'center') {
    const left = Math.floor(remaining / 2)
    return `${' '.repeat(left)}${value}${' '.repeat(remaining - left)}`
  }
  return `${value}${' '.repeat(remaining)}`
}

function normalizeRow(values: readonly string[], length: number): string[] {
  return Array.from({ length }, (_, index) => values[index] ?? '')
}

function normalizeAlignments(
  values: readonly TableAlignment[],
  length: number,
): TableAlignment[] {
  return Array.from({ length }, (_, index) => values[index] ?? null)
}

function normalizeCellValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim()
}

function encodeTableCell(value: string): string {
  return normalizeCellValue(value).replace(/(?<!\\)\|/g, '\\|')
}

function decodeTableCell(value: string): string {
  return value.replace(/\\\|/g, '|')
}

function cloneTable(model: MarkdownTableModel): MarkdownTableModel {
  return {
    header: [...model.header],
    alignments: [...model.alignments],
    rows: model.rows.map((row) => [...row]),
  }
}

function moveArrayItem<T>(values: T[], from: number, to: number): void {
  const [value] = values.splice(from, 1)
  values.splice(to, 0, value)
}

const tableCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
})
