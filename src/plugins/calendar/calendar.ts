import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  createElement as createLucideElement,
} from 'lucide'
import { ItemView } from '../../components/ItemView.ts'
import { basename } from '../../vault/vault.ts'
import type { WorkspaceLeaf } from '../../workspace/workspace.ts'
import { Plugin } from '../plugins.ts'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']

export interface DatedFile {
  path: string
  date: string
}

interface CalendarViewContext {
  getDatedFiles(): DatedFile[]
  onMetadataChanged(callback: () => void): () => void
  openFile(path: string): void
}

export class CalendarView extends ItemView {
  private readonly context: CalendarViewContext
  private month: string = currentMonth()

  constructor(leaf: WorkspaceLeaf, context: CalendarViewContext) {
    super(leaf)
    this.containerEl.className = 'workspace-view calendar-view'
    this.context = context
    this.register(this.context.onMetadataChanged(() => this.render()))
  }

  getViewType(): string {
    return 'calendar'
  }

  getDisplayText(): string {
    return '日历'
  }

  setState(state: unknown): void {
    const month = (state as { month?: unknown } | null)?.month
    this.month = isMonthKey(month) ? month : currentMonth()
    this.render()
  }

  onOpen(): void {
    this.render()
  }

  private setMonth(next: string): void {
    this.month = next
    this.leaf.setViewState({ month: next })
    this.render()
  }

  private render(): void {
    this.containerEl.innerHTML = ''
    const { year, month } = parseMonth(this.month)
    const header = document.createElement('div')
    header.className = 'calendar-view__header'
    header.append(
      iconButton(ChevronLeft, '上个月', () =>
        this.setMonth(offsetMonth(this.month, -1)),
      ),
    )
    const label = document.createElement('div')
    label.className = 'calendar-view__label'
    label.textContent = `${year} 年 ${month + 1} 月`
    header.appendChild(label)
    header.append(
      iconButton(ChevronRight, '下个月', () =>
        this.setMonth(offsetMonth(this.month, 1)),
      ),
    )

    const weekdays = document.createElement('div')
    weekdays.className = 'calendar-view__weekdays'
    for (const weekday of WEEKDAYS) {
      const el = document.createElement('div')
      el.textContent = weekday
      weekdays.appendChild(el)
    }

    const filesByDate = groupFilesByDate(this.context.getDatedFiles())
    const grid = document.createElement('div')
    grid.className = 'calendar-view__grid'
    for (const day of buildMonthDays(year, month)) {
      const cell = document.createElement('div')
      cell.className = 'calendar-view__day'
      cell.classList.toggle('calendar-view__day--outside', day.month !== month)
      cell.classList.toggle('calendar-view__day--today', day.key === todayKey())

      const number = document.createElement('div')
      number.className = 'calendar-view__date'
      number.textContent = String(day.day)
      cell.appendChild(number)
      for (const file of filesByDate.get(day.key) ?? []) {
        const item = document.createElement('button')
        item.type = 'button'
        item.className = 'calendar-view__file'
        item.textContent = displayFileName(file.path)
        item.title = file.path
        item.addEventListener('click', () => this.context.openFile(file.path))
        cell.appendChild(item)
      }
      grid.appendChild(cell)
    }

    this.containerEl.append(header, weekdays, grid)
  }
}

export class CalendarPlugin extends Plugin {
  static manifest = {
    id: 'calendar',
    name: '日历',
    description: '按 frontmatter 中 dated 日期展示 Markdown 文件。',
  }

  onload(): void {
    this.registerView(
      'calendar',
      (leaf) =>
        new CalendarView(leaf, {
          getDatedFiles: () =>
            collectDatedFiles(this.app.metadataCache.getMarkdownFiles()),
          onMetadataChanged: (callback) => {
            const unsubs = [
              this.app.metadataCache.on('changed', callback),
              this.app.metadataCache.on('deleted', callback),
              this.app.metadataCache.on('resolved', callback),
            ]
            return () => unsubs.forEach((unsub) => unsub())
          },
          openFile: (path) => this.app.openFile(path),
        }),
    )
    this.addRibbonIcon({
      id: 'calendar',
      title: '日历',
      icon: CalendarDays,
      onClick: () => this.app.openViewTab('calendar', '日历'),
    })
  }
}

export function collectDatedFiles(
  files: ReadonlyArray<{ path: string; frontmatter: Record<string, unknown> }>,
): DatedFile[] {
  const dated: DatedFile[] = []
  for (const file of files) {
    const date =
      normalizeDateKey(file.frontmatter.dated) ?? dateFromFilename(file.path)
    if (date) dated.push({ path: file.path, date })
  }
  return dated.sort((a, b) => a.path.localeCompare(b.path))
}

export function buildMonthDays(
  year: number,
  month: number,
): Array<{ key: string; day: number; month: number }> {
  const first = new Date(year, month, 1)
  const offset = (first.getDay() + 6) % 7
  const firstVisible = new Date(year, month, 1 - offset)
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const weeks = Math.ceil((offset + daysInMonth) / 7)
  return Array.from({ length: weeks * 7 }, (_, index) => {
    const date = new Date(
      firstVisible.getFullYear(),
      firstVisible.getMonth(),
      firstVisible.getDate() + index,
    )
    return {
      key: formatDateKey(date),
      day: date.getDate(),
      month: date.getMonth(),
    }
  })
}

function groupFilesByDate(files: DatedFile[]): Map<string, DatedFile[]> {
  const result = new Map<string, DatedFile[]>()
  for (const file of files) {
    const entries = result.get(file.date) ?? []
    entries.push(file)
    result.set(file.date, entries)
  }
  return result
}

function iconButton(
  icon: Parameters<typeof createLucideElement>[0],
  title: string,
  onClick: () => void,
): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'calendar-view__nav'
  button.title = title
  const svg = createLucideElement(icon)
  svg.setAttribute('width', '15')
  svg.setAttribute('height', '15')
  button.appendChild(svg)
  button.addEventListener('click', onClick)
  return button
}

function normalizeDateKey(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim())
  if (!match) return null
  return dateFromParts(match[1], match[2], match[3])
}

function dateFromFilename(path: string): string | null {
  const name = basename(path)
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const match = datePrefix(stem)
  if (!match) return null
  return dateFromParts(
    match[1] ?? match[4],
    match[2] ?? match[5],
    match[3] ?? match[6],
  )
}

export function displayFileName(path: string): string {
  const name = basename(path)
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const extension = dot > 0 ? name.slice(dot) : ''
  const match = datePrefix(stem)
  if (
    !match ||
    !dateFromParts(
      match[1] ?? match[4],
      match[2] ?? match[5],
      match[3] ?? match[6],
    )
  ) {
    return name
  }
  const remainder = stem.slice(match[0].length).replace(/^[\s._-]+/, '')
  return remainder ? `${remainder}${extension}` : name
}

function datePrefix(value: string): RegExpExecArray | null {
  return /^(?:(\d{4})-(\d{2})-(\d{2})|(\d{4})(\d{2})(\d{2}))/.exec(value)
}

function dateFromParts(
  yearText: string,
  monthText: string,
  dayText: string,
): string | null {
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
    ? formatDateKey(date)
    : null
}

function currentMonth(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

function parseMonth(value: string): { year: number; month: number } {
  const [year, month] = value.split('-').map(Number)
  return { year, month: month - 1 }
}

function isMonthKey(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
}

function offsetMonth(month: string, offset: number): string {
  const { year, month: monthIndex } = parseMonth(month)
  const date = new Date(year, monthIndex + offset, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function todayKey(): string {
  return formatDateKey(new Date())
}

function formatDateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}
