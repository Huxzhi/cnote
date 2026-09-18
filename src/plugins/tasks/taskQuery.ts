import type { CachedMetadata } from '../../metadata/metadataCache.ts'
import { isOpenTask } from '../../lib/taskStatus.ts'
import {
  dateFromFilePrefix,
  normalizeDateKey,
} from '../../metadata/fileDate.ts'

export type TaskCompletionFilter = 'open' | 'completed' | 'all' | 'cancelled' | 'deferred' | 'migrated' | 'in-progress'
export type TaskSort =
  | 'due'
  | 'due-desc'
  | 'completion'
  | 'completion-desc'
  | 'path'

export interface TaskPropertyFilter {
  key: string
  value: string
}

export interface TaskFilter {
  completion: TaskCompletionFilter
  query: string
  path: string
  tags: string[]
  properties: TaskPropertyFilter[]
  sort: TaskSort
}

export interface TaskRecord {
  id: string
  path: string
  line: number
  text: string
  sourceText?: string
  checked: boolean
  status: string | null
  heading: string | null
  tags: string[]
  fields: Record<string, string>
}

export interface TaskPage<T> {
  items: T[]
  page: number
  pageCount: number
  first: number
  last: number
}

export function paginateTasks<T>(
  items: readonly T[],
  requestedPage: number,
  pageSize: number,
): TaskPage<T> {
  const size = Math.max(1, Math.floor(pageSize))
  const pageCount = Math.ceil(items.length / size)
  const page = pageCount === 0
    ? 1
    : Math.min(Math.max(1, Math.floor(requestedPage)), pageCount)
  const start = (page - 1) * size
  const pageItems = items.slice(start, start + size)
  return {
    items: pageItems,
    page,
    pageCount,
    first: pageItems.length ? start + 1 : 0,
    last: start + pageItems.length,
  }
}

export function collectTasks(
  files: ReadonlyArray<
    Pick<CachedMetadata, 'path' | 'lists'> &
    Partial<Pick<CachedMetadata, 'frontmatter'>>
  >,
): TaskRecord[] {
  return files.flatMap((file) => {
    const defaultDue = normalizeDateKey(file.frontmatter?.dated) ??
      dateFromFilePrefix(file.path)
    return file.lists
      .filter((item) =>
        item.kind === 'task' && hasReadableTaskText(item.visual || item.text)
      )
      .map((item) => {
        const fields = { ...item.fields }
        applyDefaultDue(fields, defaultDue)
        return {
          id: `${file.path}\0${item.line}`,
          path: file.path,
          line: item.line,
          text: item.visual || item.text,
          sourceText: item.text,
          checked: item.checked,
          status: item.status,
          heading: item.heading,
          tags: [...item.tags],
          fields,
        }
      })
  })
}

function hasReadableTaskText(text: string): boolean {
  return /[A-Za-z\p{Script=Han}]/u.test(text)
}

function applyDefaultDue(
  fields: Record<string, string>,
  defaultDue: string | null,
): void {
  if (!defaultDue) return
  const dueKey = Object.keys(fields).find((key) => normalize(key) === 'due')
  if (dueKey === undefined) fields.due = defaultDue
  else if (!fields[dueKey].trim()) fields[dueKey] = defaultDue
}

export function filterTasks(
  tasks: readonly TaskRecord[],
  filter: TaskFilter,
): TaskRecord[] {
  const query = normalize(filter.query)
  const path = normalize(filter.path)
  const tags = filter.tags.map(normalizeTag).filter(Boolean)
  const properties = filter.properties
    .map((property) => ({
      key: normalize(property.key),
      value: normalize(property.value),
    }))
    .filter((property) => property.key)

  return tasks
    .filter((task) => {
      if (filter.completion === 'open' && !isOpenTask(task)) return false
      if (filter.completion === 'completed' && !task.checked) return false
      if (filter.completion === 'cancelled' && task.status !== '-') return false
      if (filter.completion === 'deferred' && task.status !== '>') return false
      if (filter.completion === 'migrated' && task.status !== '<') return false
      if (filter.completion === 'in-progress' && task.status !== '/') return false
      if (path && !normalize(task.path).includes(path)) return false
      if (query && !taskSearchText(task).includes(query)) return false
      const taskTags = task.tags.map(normalizeTag)
      if (
        tags.some((tag) =>
          !taskTags.some(
            (candidate) => candidate === tag || candidate.startsWith(`${tag}/`),
          ))
      ) return false
      const taskFields = normalizedFields(task.fields)
      if (
        properties.some(({ key, value }) => {
          const candidate = taskFields.get(key)
          return candidate === undefined || (value && !candidate.includes(value))
        })
      ) return false
      return true
    })
    .sort((left, right) => compareTasks(left, right, filter.sort))
}

function compareTasks(
  left: TaskRecord,
  right: TaskRecord,
  sort: TaskSort,
): number {
  if (sort === 'path') return compareByPath(left, right)
  const field = sort.startsWith('completion') ? 'completion' : 'due'
  const direction = sort.endsWith('-desc') ? -1 : 1
  return compareByDateField(left, right, field, direction)
}

function taskSearchText(task: TaskRecord): string {
  return normalize([
    task.text,
    task.path,
    task.heading ?? '',
    ...task.tags,
    ...Object.keys(task.fields),
    ...Object.values(task.fields),
  ].join('\n'))
}

function normalizedFields(fields: Readonly<Record<string, string>>): Map<string, string> {
  return new Map(
    Object.entries(fields).map(([key, value]) => [normalize(key), normalize(value)]),
  )
}

function compareByDateField(
  left: TaskRecord,
  right: TaskRecord,
  field: 'due' | 'completion',
  direction: 1 | -1,
): number {
  const leftDate = fieldTimestamp(left.fields, field)
  const rightDate = fieldTimestamp(right.fields, field)
  if (leftDate !== null && rightDate !== null) {
    const compared = leftDate - rightDate
    if (compared !== 0) return compared * direction
  } else if (leftDate !== null) return -1
  else if (rightDate !== null) return 1
  return compareByPath(left, right)
}

function fieldTimestamp(
  fields: Readonly<Record<string, string>>,
  field: 'due' | 'completion',
): number | null {
  const value = fieldValue(fields, field)?.trim()
  if (!value) return null
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:(?:T|\s).+)?$/.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (
    month < 1 || month > 12 || day < 1 ||
    day > new Date(Date.UTC(year, month, 0)).getUTCDate()
  ) return null
  const timestamp = value.length === 10
    ? Date.UTC(year, month - 1, day)
    : Date.parse(value.replace(' ', 'T'))
  return Number.isFinite(timestamp) ? timestamp : null
}

function compareByPath(left: TaskRecord, right: TaskRecord): number {
  return left.path.localeCompare(right.path) || left.line - right.line
}

export function fieldValue(
  fields: Readonly<Record<string, string>>,
  key: string,
): string | null {
  const normalizedKey = normalize(key)
  for (const [candidate, value] of Object.entries(fields))
    if (normalize(candidate) === normalizedKey) return value
  return null
}

function normalize(value: string): string {
  return value.trim().toLocaleLowerCase()
}

function normalizeTag(value: string): string {
  return normalize(value).replace(/^#/, '')
}
