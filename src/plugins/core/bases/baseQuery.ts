import { parse } from 'yaml'
import type {
  CachedFile,
  CachedMetadata,
  MetadataCache,
} from '../../../metadata/metadataCache.ts'
import { dirname } from '../../../vault/adapters/VaultAdapter.ts'
import { compileBaseExpression, type Expression } from './baseExpression.ts'

export type BaseFilter =
  | string
  | { and: BaseFilter[] }
  | { or: BaseFilter[] }
  | { not: BaseFilter[] }

export interface BasePropertyConfig {
  displayName?: string
}

export interface BaseSort {
  property: string
  direction: 'ASC' | 'DESC'
}

export interface BaseViewConfig {
  type: 'list' | 'table' | 'cards' | string
  name: string
  limit?: number
  filters?: BaseFilter
  order: string[]
  sort: BaseSort[]
  summaries: Record<string, string>
  groupBy?: BaseSort
}

export interface BaseConfig {
  filters?: BaseFilter
  formulas: Record<string, string>
  properties: Record<string, BasePropertyConfig>
  views: BaseViewConfig[]
}

export interface BaseParseResult {
  config: BaseConfig | null
  error: string | null
}

export interface BaseRow {
  source: CachedFile
  markdown: CachedMetadata | null
  file: {
    name: string
    path: string
    ext: string
    folder: string
    mtime: number
    size: number
    tags: string[]
    links: string[]
    backlinks: string[]
  }
  note: Record<string, unknown>
  formula: Record<string, unknown>
  context?: BaseRow
}

export interface BaseQueryResult {
  rows: BaseRow[]
  total: number
  view: BaseViewConfig
  summaries: Record<string, string>
  error: string | null
}

const DEFAULT_VIEW: BaseViewConfig = {
  type: 'list',
  name: 'List',
  order: ['file.name'],
  sort: [],
  summaries: {},
}

const rowCaches = new WeakMap<MetadataCache, { revision: number; rows: BaseRow[] }>()
const nameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function baseRows(metadata: MetadataCache): BaseRow[] {
  const revision = metadata.getQueryRevision?.()
  const cached = rowCaches.get(metadata)
  if (revision !== undefined && cached?.revision === revision) return cached.rows
  const rows = metadata.getFiles().map(file => createRow(file, metadata.get(file.path), metadata, {}))
  if (revision !== undefined) rowCaches.set(metadata, { revision, rows })
  return rows
}

export function parseBaseConfig(source: string): BaseParseResult {
  try {
    const parsed: unknown = source.trim() === '' ? {} : parse(source)
    if (!isRecord(parsed))
      return { config: null, error: 'Base 顶层必须是 YAML 对象' }

    const properties: Record<string, BasePropertyConfig> = {}
    if (isRecord(parsed.properties)) {
      for (const [key, value] of Object.entries(parsed.properties)) {
        if (!isRecord(value)) continue
        properties[key] = {
          displayName:
            typeof value.displayName === 'string'
              ? value.displayName
              : undefined,
        }
      }
    }

    const formulas: Record<string, string> = {}
    if (isRecord(parsed.formulas)) {
      for (const [key, value] of Object.entries(parsed.formulas)) {
        if (typeof value === 'string') formulas[key] = value
      }
    }

    const views = Array.isArray(parsed.views)
      ? parsed.views.flatMap((value, index) => {
          const view = parseView(value, index)
          return view ? [view] : []
        })
      : []

    return {
      config: {
        filters: parseFilter(parsed.filters),
        formulas,
        properties,
        views: views.length > 0 ? views : [DEFAULT_VIEW],
      },
      error: null,
    }
  } catch (error) {
    return {
      config: null,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

export function queryBase(
  config: BaseConfig,
  metadata: MetadataCache,
  viewIndex = 0,
  search = '',
  sourcePath?: string,
): BaseQueryResult {
  const view = config.views[viewIndex] ?? config.views[0] ?? DEFAULT_VIEW
  try {
    validateFilter(config.filters)
    validateFilter(view.filters)
    for (const [name, expression] of Object.entries(config.formulas)) {
      try { compileBaseExpression(expression) } catch (error) { throw new Error(`公式 ${name}：${error instanceof Error ? error.message : error}`) }
    }
    let rows = baseRows(metadata)
    const context = rows.find(row => row.file.path === sourcePath)
    if (sourcePath || Object.keys(config.formulas).length) rows = rows.map(base => {
      const row = { ...base, formula: {}, context }
      installFormulas(row, config.formulas)
      return row
    })
    rows = rows.filter(
      (row) =>
        evaluateFilter(config.filters, row) &&
        evaluateFilter(view.filters, row),
    )

    const normalizedSearch = search.trim().toLocaleLowerCase()
    if (normalizedSearch) {
      const properties =
        view.order.length > 0 ? view.order : ['file.name', 'file.path']
      rows = rows.filter((row) =>
        properties.some((property) =>
          displayBaseValue(getBaseProperty(row, property))
            .toLocaleLowerCase()
            .includes(normalizedSearch),
        ),
      )
    }

    const sorts = [...view.sort]
    if (view.groupBy) sorts.unshift(view.groupBy)
    if (sorts.length > 0) {
      rows.sort((left, right) => compareRows(left, right, sorts))
    } else {
      rows.sort((left, right) =>
        nameCollator.compare(left.file.name, right.file.name),
      )
    }

    const total = rows.length
    const summaries = summarizeRows(rows, view.summaries)
    if (view.limit !== undefined) rows = rows.slice(0, view.limit)
    for (const property of view.order.filter(property => property.startsWith('formula.'))) {
      for (const row of rows) getBaseProperty(row, property)
    }
    return { rows, total, view, summaries, error: null }
  } catch (error) {
    return {
      rows: [],
      total: 0,
      view,
      summaries: {},
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

export function getBaseProperty(row: BaseRow, property: string): unknown {
  const key = property.trim()
  if (key.includes('[') || key.startsWith('this.')) return evaluateExpression(key, row)
  if (key === 'file') return row.file
  if (key === 'note') return row.note
  if (key === 'formula') return row.formula
  if (key.startsWith('file.')) return getPath(row.file, key.slice(5))
  if (key.startsWith('note.')) return getPath(row.note, key.slice(5))
  if (key.startsWith('formula.')) return getPath(row.formula, key.slice(8))
  return getPath(row.note, key)
}

export function displayBaseValue(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toLocaleString()
  if (Array.isArray(value)) return value.map(displayBaseValue).join(', ')
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

export function displayPropertyName(
  property: string,
  config: BaseConfig,
): string {
  return config.properties[property]?.displayName ??
    property.replace(/^note\./, '').replace(/^file\./, '')
}

function parseView(value: unknown, index: number): BaseViewConfig | null {
  if (!isRecord(value)) return null
  const type = typeof value.type === 'string' ? value.type : 'list'
  const name =
    typeof value.name === 'string' && value.name.trim()
      ? value.name
      : `View ${index + 1}`
  const order = Array.isArray(value.order)
    ? value.order.filter((item): item is string => typeof item === 'string')
    : ['file.name']
  const limit =
    typeof value.limit === 'number' && Number.isFinite(value.limit)
      ? Math.max(0, Math.trunc(value.limit))
      : undefined
  return {
    type,
    name,
    limit,
    filters: parseFilter(value.filters),
    order,
    sort: parseSorts(value.sort ?? value.sortBy),
    summaries: parseSummaries(value.summaries),
    groupBy: parseSort(value.groupBy),
  }
}

function parseSummaries(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {}
  const summaries: Record<string, string> = {}
  for (const [property, summary] of Object.entries(value)) {
    if (typeof summary === 'string') summaries[property] = summary
  }
  return summaries
}

function parseSorts(value: unknown): BaseSort[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    const sort = parseSort(item)
    return sort ? [sort] : []
  })
}

function parseSort(value: unknown): BaseSort | undefined {
  if (!isRecord(value) || typeof value.property !== 'string') return undefined
  const rawDirection =
    typeof value.direction === 'string'
      ? value.direction.toUpperCase()
      : 'ASC'
  return {
    property: value.property,
    direction: rawDirection === 'DESC' ? 'DESC' : 'ASC',
  }
}

function parseFilter(value: unknown): BaseFilter | undefined {
  if (value === undefined) return undefined
  if (typeof value === 'string' && value.trim()) return value
  if (!isRecord(value)) throw new Error('filters 必须是非空表达式或 and / or / not 条件组')
  if (Object.keys(value).length !== 1) throw new Error('每个过滤条件组只能包含 and、or、not 中的一项')
  for (const operator of ['and', 'or', 'not'] as const) {
    const children = value[operator]
    if (!Array.isArray(children)) continue
    return {
      [operator]: children.flatMap((child) => {
        const filter = parseFilter(child)
        return filter ? [filter] : []
      }),
    } as BaseFilter
  }
  throw new Error('过滤条件组必须使用 and、or 或 not 列表')
}

function createRow(
  file: CachedFile,
  markdown: CachedMetadata | null,
  metadata: MetadataCache,
  formulas: Record<string, string>,
): BaseRow {
  const frontmatterTags = normalizeTags(markdown?.frontmatter.tags)
  const tags = [
    ...new Set([
      ...(markdown?.tags ?? []).map(normalizeTag),
      ...frontmatterTags,
    ]),
  ]
  const row: BaseRow = {
    source: file,
    markdown,
    file: {
      name: file.stem,
      path: file.path,
      ext: file.extension.replace(/^\./, ''),
      folder: dirname(file.path),
      mtime: file.mtime,
      size: file.size,
      tags,
      links: markdown?.links.map((link) => link.target) ?? [],
      get backlinks() { return [...metadata.getBacklinksForFile(file.path).sources.keys()] },
    },
    note: markdown?.frontmatter ?? {},
    formula: {},
  }
  installFormulas(row, formulas)
  return row
}

function installFormulas(row: BaseRow, formulas: Record<string, string>): void {
  const evaluating = new Set<string>()
  for (const [name, expression] of Object.entries(formulas)) {
    Object.defineProperty(row.formula, name, {
      enumerable: true, configurable: true,
      get: () => {
        if (evaluating.has(name)) throw new Error(`公式循环引用：${name}`)
        evaluating.add(name)
        try {
          const value = evaluateExpression(expression, row)
          Object.defineProperty(row.formula, name, { value, enumerable: true, configurable: true })
          return value
        } finally { evaluating.delete(name) }
      },
    })
  }
}

function evaluateFilter(
  filter: BaseFilter | undefined,
  row: BaseRow,
): boolean {
  if (filter === undefined) return true
  if (typeof filter === 'string')
    return Boolean(evaluateExpression(filter, row))
  if ('and' in filter)
    return filter.and.every((child) => evaluateFilter(child, row))
  if ('or' in filter)
    return filter.or.some((child) => evaluateFilter(child, row))
  return !filter.not.some((child) => evaluateFilter(child, row))
}

function compareValues(left: unknown, right: unknown, operator: string): boolean {
  if (operator === '==') return equalValues(left, right)
  if (operator === '!=') return !equalValues(left, right)
  if (left == null || right == null || left === '' || right === '') return false
  const comparison = compareBaseValues(left, right)
  if (operator === '>') return comparison > 0
  if (operator === '<') return comparison < 0
  if (operator === '>=') return comparison >= 0
  return comparison <= 0
}

function validateFilter(filter: BaseFilter | undefined): void {
  if (filter === undefined) return
  if (typeof filter === 'string') {
    try { compileBaseExpression(filter) }
    catch (error) { throw new Error(`过滤条件 ${filter}：${error instanceof Error ? error.message : error}`) }
  } else Object.values(filter)[0].forEach(validateFilter)
}

function evaluateExpression(source: string, row: BaseRow): unknown {
  try { return evaluateNode(compileBaseExpression(source), row) }
  catch (error) { throw new Error(`${source}：${error instanceof Error ? error.message : error}`) }
}

function evaluateNode(node: Expression, row: BaseRow): unknown {
  const evaluate = (value: Expression) => evaluateNode(value, row)
  switch (node.kind) {
    case 'literal': return node.value
    case 'name':
      if (node.name === 'file') return row.file
      if (node.name === 'note') return row.note
      if (node.name === 'formula') return row.formula
      if (node.name === 'this') {
        if (!row.context) throw new Error('当前 Base 缺少 this 上下文文件')
        return { ...row.context.note, file: row.context.file, note: row.context.note }
      }
      return Object.hasOwn(row.note, node.name) ? row.note[node.name] : undefined
    case 'member': {
      const target = evaluate(node.target)
      const key = String(evaluate(node.key))
      if (target === row.file && !Object.hasOwn(row.file, key)) throw new Error(`不支持的文件属性：file.${key}`)
      if (Array.isArray(target) && key === 'length') return target.length
      return target !== null && typeof target === 'object' && Object.hasOwn(target, key)
        ? (target as Record<string, unknown>)[key] : undefined
    }
    case 'unary': {
      const value = evaluate(node.value)
      if (node.op === '!') return !value
      if (typeof value !== 'number') throw new Error('正负号只支持数字')
      return node.op === '-' ? -value : value
    }
    case 'binary': {
      const left = evaluate(node.left)
      if (node.op === '&&') return Boolean(left) && Boolean(evaluate(node.right))
      if (node.op === '||') return Boolean(left) || Boolean(evaluate(node.right))
      const right = evaluate(node.right)
      if (['==', '!=', '>', '<', '>=', '<='].includes(node.op)) return compareValues(left, right, node.op)
      if (node.op === '+' || node.op === '-') return applyArithmetic(left, right, node.op)
      if (typeof left !== 'number' || typeof right !== 'number') throw new Error('乘除和取余只支持数字')
      if (right === 0 && node.op !== '*') throw new Error('不能除以零')
      return node.op === '*' ? left * right : node.op === '/' ? left / right : left % right
    }
    case 'call': {
      if (node.target.kind === 'name') {
        const name = node.target.name
        if (name === 'if') {
          if (node.args.length !== 3) throw new Error('if() 需要三个参数')
          return evaluate(node.args[evaluate(node.args[0]) ? 1 : 2])
        }
        const args = node.args.map(evaluate)
        if (name === 'now') return Date.now()
        if (name === 'today') { const date = new Date(); date.setHours(0, 0, 0, 0); return date.getTime() }
        if (name === 'list') return args
        if (name === 'date') {
          const date = comparableDate(args[0])
          if (date === null) throw new Error('date() 需要有效日期')
          return date
        }
      }
      if (node.target.kind !== 'member') throw new Error('不支持的函数')
      const target = evaluate(node.target.target)
      const method = String(evaluate(node.target.key))
      const args = node.args.map(evaluate)
      switch (method) {
        case 'hasTag':
        case 'inFolder':
        case 'hasLink': {
          if (target !== row.file && target !== row.context?.file) throw new Error(`${method}() 只能用于 file`)
          const file = target as BaseRow['file']
          if (method === 'hasTag') return file.tags.includes(normalizeTag(String(args[0] ?? '')))
          if (method === 'hasLink') return file.links.includes(String(args[0] ?? ''))
          const folder = String(args[0] ?? '').replace(/\/+$/, '')
          return file.folder === folder || file.folder.startsWith(`${folder}/`)
        }
        case 'contains': return Array.isArray(target) ? target.some(item => equalValues(item, args[0])) : String(target ?? '').includes(String(args[0] ?? ''))
        case 'containsAny': return Array.isArray(target) && args.some(arg => target.some(item => equalValues(item, arg)))
        case 'startsWith': return String(target ?? '').startsWith(String(args[0] ?? ''))
        case 'endsWith': return String(target ?? '').endsWith(String(args[0] ?? ''))
        case 'isEmpty': return target == null || target === '' || (Array.isArray(target) && target.length === 0)
        case 'lower': return String(target ?? '').toLowerCase()
        case 'upper': return String(target ?? '').toUpperCase()
        case 'toString': return displayBaseValue(target)
        case 'date': {
          const stamp = comparableDate(target)
          if (stamp === null) throw new Error('date() 需要有效日期')
          const date = new Date(stamp); date.setHours(0, 0, 0, 0); return date.getTime()
        }
      }
      throw new Error(`暂不支持 Base 函数：${method}`)
    }
  }
}

function equalValues(left: unknown, right: unknown): boolean {
  if (Array.isArray(left))
    return left.some((item) => equalValues(item, right))
  if (Array.isArray(right))
    return right.some((item) => equalValues(left, item))
  return left === right || String(left ?? '') === String(right ?? '')
}

function compareRows(
  left: BaseRow,
  right: BaseRow,
  sorts: BaseSort[],
): number {
  for (const sort of sorts) {
    const result = compareBaseValues(
      getBaseProperty(left, sort.property),
      getBaseProperty(right, sort.property),
    )
    if (result !== 0) return sort.direction === 'DESC' ? -result : result
  }
  return left.file.name.localeCompare(right.file.name)
}

function compareBaseValues(left: unknown, right: unknown): number {
  if (left === right) return 0
  if (left === null || left === undefined || left === '') return 1
  if (right === null || right === undefined || right === '') return -1
  if (typeof left === 'number' && typeof right === 'number')
    return left - right
  const leftDate = comparableDate(left)
  const rightDate = comparableDate(right)
  if (leftDate !== null && rightDate !== null) return leftDate - rightDate
  return nameCollator.compare(displayBaseValue(left), displayBaseValue(right))
}

function applyArithmetic(
  left: unknown,
  right: unknown,
  operator: '+' | '-',
): unknown {
  if (typeof right === 'string') {
    const duration = parseDuration(right)
    if (duration) {
      const timestamp = comparableDate(left)
      if (timestamp === null)
        throw new Error(`鏃犳硶瀵?${displayBaseValue(left)} 搴旂敤鏃堕棿闀垮害`)
      return addDuration(timestamp, duration, operator === '+' ? 1 : -1)
    }
  }
  if (operator === '-' && comparableDate(left) !== null) {
    const rightDate = comparableDate(right)
    if (rightDate !== null) return comparableDate(left)! - rightDate
  }
  if (typeof left === 'number' && typeof right === 'number')
    return operator === '+' ? left + right : left - right
  if (operator === '+') return `${displayBaseValue(left)}${displayBaseValue(right)}`
  throw new Error('Base 绠楁湳鍙敮鎸佹暟瀛楁垨鏃ユ湡')
}

interface DurationParts {
  years: number
  months: number
  milliseconds: number
}

function parseDuration(value: string): DurationParts | null {
  const source = value.trim()
  const pattern =
    /([+-]?\d+(?:\.\d+)?)\s*(years?|yrs?|y|months?|mons?|M|weeks?|w|days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)/g
  let match: RegExpExecArray | null
  let end = 0
  const duration: DurationParts = { years: 0, months: 0, milliseconds: 0 }
  while ((match = pattern.exec(source))) {
    if (source.slice(end, match.index).trim() !== '') return null
    end = pattern.lastIndex
    const amount = Number(match[1])
    const unit = match[2]
    if (unit === 'M' || /^mon/i.test(unit)) duration.months += amount
    else if (/^y/i.test(unit)) duration.years += amount
    else if (/^w/i.test(unit))
      duration.milliseconds += amount * 7 * 24 * 60 * 60 * 1000
    else if (/^d/i.test(unit))
      duration.milliseconds += amount * 24 * 60 * 60 * 1000
    else if (/^h/i.test(unit))
      duration.milliseconds += amount * 60 * 60 * 1000
    else if (/^m/i.test(unit))
      duration.milliseconds += amount * 60 * 1000
    else duration.milliseconds += amount * 1000
  }
  if (end === 0 || source.slice(end).trim() !== '') return null
  return duration
}

function addDuration(
  timestamp: number,
  duration: DurationParts,
  direction: 1 | -1,
): number {
  const date = new Date(timestamp)
  if (duration.years)
    date.setFullYear(date.getFullYear() + direction * duration.years)
  if (duration.months)
    date.setMonth(date.getMonth() + direction * duration.months)
  return date.getTime() + direction * duration.milliseconds
}

function comparableDate(value: unknown): number | null {
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'number')
    return Math.abs(value) >= 10_000_000_000 ? value : null
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/.test(value)
  ) return null
  const timestamp = Date.parse(value)
  return Number.isNaN(timestamp) ? null : timestamp
}

function summarizeRows(
  rows: BaseRow[],
  summaries: Record<string, string>,
): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [property, summary] of Object.entries(summaries)) {
    const values = rows.flatMap((row) => {
      const value = getBaseProperty(row, property)
      return Array.isArray(value) ? value : [value]
    })
    if (summary.toLocaleLowerCase() === 'unique') {
      result[property] = String(
        new Set(
          values
            .filter((value) => value !== null && value !== undefined && value !== '')
            .map((value) => displayBaseValue(value)),
        ).size,
      )
    }
  }
  return result
}

function getPath(value: unknown, path: string): unknown {
  let current = value
  for (const part of path.split('.')) {
    if (!isRecord(current)) return undefined
    current = current[part]
  }
  return current
}

function normalizeTags(value: unknown): string[] {
  if (Array.isArray(value))
    return value.map(String).map(normalizeTag).filter(Boolean)
  if (typeof value === 'string')
    return value.split(',').map(normalizeTag).filter(Boolean)
  return []
}

function normalizeTag(value: string): string {
  return value.trim().replace(/^#/, '')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
