import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  createElement as createLucideElement,
} from 'lucide'
import { ItemView } from '../../components/ItemView.ts'
import { basename } from '../../vault/adapters/VaultAdapter.ts'
import type { WorkspaceLeaf } from '../../workspace/runtime.ts'
import { Plugin } from '../plugins.ts'
import type { DailyNotesApi } from '../core/daily-notes/dailyNotes.ts'
import { Notice } from '../../components/Notice.ts'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']

export interface DatedFile {
  path: string
  date: string
}

export interface CalendarItem {
  path?: string
  date: string
  text: string
  line?: number
  kind:
    | 'file'
    | 'list'
    | 'task'
    | 'bujo'
    | 'external-event'
    | 'external-reminder'
  checked?: boolean
  depth?: number
  details?: string
}

export interface CalendarDayContent {
  reminders: CalendarItem[]
  externalEvents: CalendarItem[]
  files: CalendarItem[]
}

export interface RemoteCalendarEvent {
  title: string
  start: string
  end: string
  isAllDay: boolean
  calendar: string
}

export interface RemoteReminder {
  title: string
  due: string
  priority: string
}

interface CalendarPluginData {
  sourceUrl: string
  fetchedAt: number
  responseTime?: string
  events: RemoteCalendarEvent[]
  reminders: RemoteReminder[]
}

interface CalendarSyncState {
  fetchedAt: number | null
  refreshing: boolean
  error: string | null
}

type CalendarMode = 'day' | 'week' | 'month'

export interface CalendarPluginApi {
  getItems(): CalendarItem[]
  getSyncState(): CalendarSyncState
  refresh(): Promise<void>
  onChange(callback: () => void): () => void
}

export class CalendarView extends ItemView {
  private readonly api: CalendarPluginApi
  private month: string = currentMonth()
  private date: string = todayKey()
  private mode: CalendarMode = 'month'

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.contentEl.className = 'workspace-view-content calendar-view'
    this.api = this.app.getPluginApi<CalendarPluginApi>('calendar')!
    const refresh = () => this.render()
    this.register(this.app.metadataCache.on('changed', refresh))
    this.register(this.app.metadataCache.on('deleted', refresh))
    this.register(this.app.metadataCache.on('resolved', refresh))
    this.register(this.api.onChange(refresh))
  }

  getViewType(): string {
    return 'calendar'
  }

  getDisplayText(): string {
    return '日历'
  }

  setState(state: unknown): void {
    const viewState = state as {
      month?: unknown
      date?: unknown
      mode?: unknown
    } | null
    const month = viewState?.month
    this.month = isMonthKey(month) ? month : currentMonth()
    this.date = normalizeDateKey(viewState?.date) ?? (
      this.month === currentMonth() ? todayKey() : `${this.month}-01`
    )
    this.mode = isCalendarMode(viewState?.mode) ? viewState.mode : 'month'
    this.render()
  }

  getState(): unknown {
    return { month: this.month, date: this.date, mode: this.mode }
  }

  onOpen(): void {
    this.render()
  }

  private setMonth(next: string): void {
    this.month = next
    this.date = `${next}-01`
    this.commitState()
  }

  private setMode(mode: CalendarMode): void {
    this.mode = mode
    this.commitState()
  }

  private goToday(): void {
    const today = todayKey()
    this.date = today
    this.month = today.slice(0, 7)
    this.commitState()
  }

  private move(offset: number): void {
    if (this.mode === 'month') {
      this.setMonth(offsetMonth(this.month, offset))
      return
    }
    this.date = offsetDate(this.date, offset * (this.mode === 'week' ? 7 : 1))
    this.month = this.date.slice(0, 7)
    this.commitState()
  }

  private commitState(): void {
    this.leaf.setViewData(this.getState())
    this.render()
  }

  private render(): void {
    if (!this.app.metadataCache.initialized) { this.contentEl.textContent = '正在初始化索引…'; return }
    this.contentEl.innerHTML = ''
    const days = this.mode === 'month'
      ? (() => {
          const { year, month } = parseMonth(this.month)
          return buildMonthDays(year, month)
        })()
      : this.mode === 'week'
        ? buildWeekDays(this.date)
        : [buildCalendarDay(this.date)]
    const header = document.createElement('div')
    header.className = 'calendar-view__header'
    header.append(
      iconButton(
        ChevronLeft,
        this.mode === 'month'
          ? '上个月'
          : this.mode === 'week' ? '上一周' : '上一天',
        () => this.move(-1),
      ),
    )
    const label = document.createElement('div')
    label.className = 'calendar-view__label'
    label.textContent = this.mode === 'month'
      ? formatMonthLabel(this.month)
      : this.mode === 'week'
        ? formatWeekLabel(days)
        : formatDayLabel(this.date)
    header.appendChild(label)
    header.append(
      iconButton(
        ChevronRight,
        this.mode === 'month'
          ? '下个月'
          : this.mode === 'week' ? '下一周' : '下一天',
        () => this.move(1),
      ),
    )

    const switcher = document.createElement('div')
    switcher.className = 'calendar-view__switcher'
    const syncGroup = document.createElement('div')
    syncGroup.className = 'calendar-view__sync-group'
    const syncState = this.api.getSyncState()
    const syncStatus = document.createElement('span')
    syncStatus.className = 'calendar-view__sync-status'
    syncStatus.textContent = syncState.error
      ? `更新失败：${syncState.error}`
      : syncState.fetchedAt === null
        ? '尚未同步'
        : `更新于 ${formatSyncTime(syncState.fetchedAt)}`
    const refresh = iconButton(RefreshCw, '立即更新日历', () => {
      void this.api.refresh()
    })
    refresh.classList.add('calendar-view__refresh')
    refresh.disabled = syncState.refreshing
    refresh.classList.toggle('calendar-view__refresh--loading', syncState.refreshing)
    syncGroup.append(syncStatus, refresh)
    switcher.appendChild(syncGroup)
    const today = document.createElement('button')
    today.type = 'button'
    today.className = 'calendar-view__today'
    today.textContent = '今天'
    today.title = '跳转到今天'
    today.addEventListener('click', () => this.goToday())
    switcher.appendChild(today)
    const modeGroup = document.createElement('div')
    modeGroup.className = 'calendar-view__mode-group'
    for (const [mode, text] of [
      ['day', '日'],
      ['week', '周'],
      ['month', '月'],
    ] as const) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'calendar-view__mode'
      button.classList.toggle('calendar-view__mode--active', this.mode === mode)
      button.textContent = text
      button.addEventListener('click', () => this.setMode(mode))
      modeGroup.appendChild(button)
    }
    switcher.appendChild(modeGroup)

    const weekdays = document.createElement('div')
    weekdays.className = 'calendar-view__weekdays'
    for (const weekday of WEEKDAYS) {
      const el = document.createElement('div')
      el.textContent = weekday
      weekdays.appendChild(el)
    }

    const itemsByDate = groupItemsByDate(this.api.getItems())
    const dailyNotes = this.app.getPluginApi<DailyNotesApi>('daily-notes')
    if (this.mode === 'day') {
      const dayContent = collectCalendarDayContent(
        itemsByDate.get(this.date) ?? [],
        this.date,
      )
      const dayView = document.createElement('div')
      dayView.className = 'calendar-view__day-page'

      const summary = document.createElement('div')
      summary.className = 'calendar-view__day-summary'
      const summaryText = document.createElement('div')
      summaryText.className = 'calendar-view__day-summary-text'
      const activeReminderCount = dayContent.reminders.filter(
        (item) => item.checked !== true,
      ).length
      summaryText.textContent = activeReminderCount || dayContent.externalEvents.length
        ? `${activeReminderCount} 项提醒 · ${dayContent.externalEvents.length} 个外部日程`
        : '当天没有提醒或外部日程'
      summary.appendChild(summaryText)
      if (dailyNotes) {
        const dailyNote = document.createElement('button')
        dailyNote.type = 'button'
        dailyNote.className = 'calendar-view__daily-note'
        dailyNote.textContent = '打开日记'
        dailyNote.title = `打开或创建 ${this.date} 的日记`
        dailyNote.addEventListener('click', () => {
          void dailyNotes.openDailyNote(this.date).catch((error) => {
            const detail = error instanceof Error ? error.message : String(error)
            new Notice(`创建日记失败：${detail}`)
          })
        })
        summary.appendChild(dailyNote)
      }
      dayView.append(
        summary,
        createDaySection(
          '当天提醒事项',
          dayContent.reminders,
          '当天没有提醒事项。',
          (path) => this.app.workspace.openFile(path),
        ),
        createDaySection(
          '外部日程',
          dayContent.externalEvents,
          '当天没有外部日程。',
          (path) => this.app.workspace.openFile(path),
        ),
        createDaySection(
          '关联笔记',
          dayContent.files,
          '当天没有关联笔记。',
          (path) => this.app.workspace.openFile(path),
        ),
      )
      this.contentEl.append(header, switcher, dayView)
      return
    }
    const grid = document.createElement('div')
    grid.className = 'calendar-view__grid'
    grid.classList.toggle('calendar-view__grid--week', this.mode === 'week')
    for (const day of days) {
      const dayItems = itemsByDate.get(day.key) ?? []
      const dateFiles = dayItems.filter(
        (item) => item.kind === 'file' && item.path !== undefined && isDateOnlyFile(item.path, day.key),
      )
      const cell = document.createElement('div')
      cell.className = 'calendar-view__day'
      cell.classList.toggle('calendar-view__day--outside', day.key.slice(0, 7) !== this.month)
      cell.classList.toggle('calendar-view__day--today', day.key === todayKey())

      const number = document.createElement(dateFiles.length || dailyNotes ? 'button' : 'div')
      number.className = 'calendar-view__date'
      number.classList.toggle(
        'calendar-view__date--linked',
        dateFiles.length > 0,
      )
      number.classList.toggle(
        'calendar-view__date--create',
        dateFiles.length === 0 && dailyNotes !== null,
      )
      number.textContent = String(day.day)
      if (dateFiles.length) {
        const target = dateFiles[0]
        number.setAttribute('type', 'button')
        number.title = dateFiles.map((file) => file.path).join('\n')
        number.addEventListener('click', () =>
          this.app.workspace.openFile(target.path!),
        )
      } else if (dailyNotes) {
        number.setAttribute('type', 'button')
        number.title = `打开或创建 ${day.key} 的日记`
        number.addEventListener('click', () => {
          void dailyNotes.openDailyNote(day.key).catch((error) => {
            const detail = error instanceof Error ? error.message : String(error)
            new Notice(`创建日记失败：${detail}`)
          })
        })
      }
      cell.appendChild(number)
      for (const entry of dayItems) {
        if (entry.kind === 'file' && entry.path !== undefined && isDateOnlyFile(entry.path, day.key))
          continue
        const item = document.createElement(entry.path ? 'button' : 'div')
        if (item instanceof HTMLButtonElement) item.type = 'button'
        item.className = 'calendar-view__file'
        const localListItem = isLocalListItem(entry)
        item.classList.toggle('calendar-view__list-item', localListItem)
        if (localListItem)
          item.classList.add(`calendar-view__list-item--${entry.kind}`)
        item.classList.toggle('calendar-view__external-event', entry.kind === 'external-event')
        item.classList.toggle('calendar-view__external-reminder', entry.kind === 'external-reminder')
        item.classList.toggle('calendar-view__list-item--checked', entry.checked === true)
        if (localListItem)
          item.style.paddingInlineStart = `${2 + (entry.depth ?? 0) * 12}px`
        item.textContent = entry.text
        item.title = entry.details ?? (entry.line === undefined ? entry.path ?? '' : `${entry.path}:${entry.line + 1}`)
        if (entry.path)
          item.addEventListener('click', () =>
            this.app.workspace.openFile(entry.path!),
          )
        cell.appendChild(item)
      }
      grid.appendChild(cell)
    }

    this.contentEl.append(header, switcher, weekdays, grid)
  }
}

export class CalendarPlugin extends Plugin {
  static manifest = {
    version: '1.0.0', apiVersion: 1, execution: 'host',
    permissions: ["metadata.read","vault.read","ui.views","ui.commands"],
    vaultPaths: ['**'],

    id: 'calendar',
    name: '日历',
    description: '按日期展示 Markdown 文件、提醒和外部日程，支持日、周、月视图。',
  }

  static readonly SOURCE_URL = 'https://status.huxzhi.workers.dev/?key=iphone_status'
  private static readonly CACHE_TTL = 5 * 60 * 1000

  private data: CalendarPluginData = {
    sourceUrl: CalendarPlugin.SOURCE_URL,
    fetchedAt: 0,
    events: [],
    reminders: [],
  }
  private refreshing = false
  private error: string | null = null
  private renderers = new Set<() => void>()
  private refreshPromise: Promise<void> | null = null
  private refreshTimer: number | null = null

  async onload(): Promise<void> {
    const stored = await this.loadData<unknown>()
    this.data = parseStoredCalendarData(stored) ?? this.data
    this.registerApi<CalendarPluginApi>({
      getItems: () => !this.app.metadataCache.initialized ? [] : [
        ...collectCalendarItems(this.app.metadataCache.values()),
        ...collectRemoteCalendarItems(this.data.events),
        ...collectRemoteReminderItems(this.data.reminders),
      ],
      getSyncState: () => ({
        fetchedAt: this.data.fetchedAt || null,
        refreshing: this.refreshing,
        error: this.error,
      }),
      refresh: () => this.refreshRemoteCalendar(true),
      onChange: (callback) => {
        this.renderers.add(callback)
        return () => this.renderers.delete(callback)
      },
    })
    this.registerView('calendar', (leaf) => new CalendarView(leaf))
    this.addRibbonIcon({
      id: 'calendar',
      title: '日历',
      icon: CalendarDays,
      onClick: () => this.app.workspace.openView('calendar', '日历'),
    })
    this.register(() => {
      if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer)
    })
    if (Date.now() - this.data.fetchedAt >= CalendarPlugin.CACHE_TTL)
      void this.refreshRemoteCalendar(false)
    else
      this.scheduleRefresh(CalendarPlugin.CACHE_TTL - (Date.now() - this.data.fetchedAt))
  }

  private refreshRemoteCalendar(force: boolean): Promise<void> {
    if (this.refreshPromise) return this.refreshPromise
    if (!force && Date.now() - this.data.fetchedAt < CalendarPlugin.CACHE_TTL)
      return Promise.resolve()
    this.refreshing = true
    this.error = null
    this.renderAll()
    this.refreshPromise = fetch(CalendarPlugin.SOURCE_URL)
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const payload: unknown = await response.json()
        const parsed = parseCalendarStatusResponse(payload)
        this.data = {
          sourceUrl: CalendarPlugin.SOURCE_URL,
          fetchedAt: Date.now(),
          responseTime: parsed.responseTime,
          events: parsed.events,
          reminders: parsed.reminders,
        }
        await this.saveData(this.data)
      })
      .catch((error: unknown) => {
        this.error = error instanceof Error ? error.message : String(error)
      })
      .finally(() => {
        this.refreshing = false
        this.refreshPromise = null
        this.renderAll()
        this.scheduleRefresh(CalendarPlugin.CACHE_TTL)
      })
    return this.refreshPromise
  }

  private scheduleRefresh(delay: number): void {
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer)
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = null
      void this.refreshRemoteCalendar(false)
    }, Math.max(1_000, delay))
  }

  private renderAll(): void {
    for (const render of this.renderers) render()
  }
}

export function parseCalendarStatusResponse(value: unknown): {
  responseTime?: string
  events: RemoteCalendarEvent[]
  reminders: RemoteReminder[]
} {
  if (!isRecord(value) || value.code !== '0' || !isRecord(value.data))
    throw new Error('接口返回格式不正确')
  if (!Array.isArray(value.data.calList))
    throw new Error('接口缺少 data.calList')
  const events: RemoteCalendarEvent[] = []
  for (const item of value.data.calList) {
    if (!isRecord(item)) continue
    const { title, start, end, calendar, isAllDay } = item
    if (
      typeof title !== 'string' || typeof start !== 'string' ||
      typeof end !== 'string' || typeof calendar !== 'string' ||
      typeof isAllDay !== 'boolean' || !isIsoDateTime(start) || !isIsoDateTime(end)
    ) continue
    events.push({ title, start, end, calendar, isAllDay })
  }
  const reminders: RemoteReminder[] = []
  const remList = Array.isArray(value.data.remList) ? value.data.remList : []
  for (const item of remList) {
    if (!isRecord(item)) continue
    const { title, due, priority } = item
    if (
      typeof title !== 'string' || typeof due !== 'string' ||
      !isIsoDateTime(due)
    ) continue
    reminders.push({
      title,
      due,
      priority: typeof priority === 'string' ? priority : '',
    })
  }
  return {
    responseTime: typeof value.time === 'string' ? value.time : undefined,
    events,
    reminders,
  }
}

export function collectRemoteReminderItems(
  reminders: ReadonlyArray<RemoteReminder>,
): CalendarItem[] {
  return reminders.map<CalendarItem>((reminder) => {
    const date = reminder.due.slice(0, 10)
    const time = reminder.due.slice(11, 16)
    const allDay = isAllDayReminder(reminder)
    const schedule = allDay ? `${date} 全天` : `${date} ${time}`
    return {
      date,
      text: allDay ? reminder.title : `${time} ${reminder.title}`,
      kind: 'external-reminder',
      details: reminder.priority
        ? `提醒事项 · 优先级：${reminder.priority}\n${schedule}`
        : `提醒事项\n${schedule}`,
    }
  }).sort((a, b) =>
    a.date.localeCompare(b.date) || a.text.localeCompare(b.text))
}

export function collectRemoteCalendarItems(
  events: ReadonlyArray<RemoteCalendarEvent>,
): CalendarItem[] {
  return events.flatMap<CalendarItem>((event) =>
    calendarEventDates(event).map((date) => ({
      date,
      text: event.isAllDay
        ? event.title
        : `${event.start.slice(11, 16)} ${event.title}`,
      kind: 'external-event',
      details: `${event.calendar}\n${formatEventRange(event)}`,
    })),
  ).sort((a, b) => a.date.localeCompare(b.date) || a.text.localeCompare(b.text))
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

export function collectCalendarItems(
  files: ReadonlyArray<{
    path: string
    frontmatter: Record<string, unknown>
    lists: ReadonlyArray<{
      kind: 'list' | 'task' | 'bujo'
      visual: string
      line: number
      checked: boolean
      parent: number | null
      fields: Record<string, string>
    }>
  }>,
): CalendarItem[] {
  const items: CalendarItem[] = collectDatedFiles(files).map((file) => ({
    ...file,
    text: displayFileName(file.path),
    kind: 'file',
  }))
  for (const file of files) {
    const fileDate =
      normalizeDateKey(file.frontmatter.dated) ?? dateFromFilename(file.path)
    const byLine = new Map(file.lists.map((item) => [item.line, item]))
    const dates = new Map<number, string>()
    for (const listItem of file.lists) {
      const explicitDate = normalizeDateKey(listItem.fields.due)
      const date = listItem.kind === 'list'
        ? explicitDate
        : explicitDate ?? fileDate
      if (date) dates.set(listItem.line, date)
    }
    for (const listItem of file.lists) {
      const date = dates.get(listItem.line) ?? null
      if (!date || !listItem.visual) continue
      let depth = 0
      let parentLine = listItem.parent
      const seen = new Set<number>()
      while (parentLine !== null && !seen.has(parentLine)) {
        seen.add(parentLine)
        if (dates.get(parentLine) !== date) break
        const parent = byLine.get(parentLine)
        if (!parent) break
        depth++
        parentLine = parent.parent
      }
      items.push({
        path: file.path,
        date,
        text: listItem.visual,
        line: listItem.line,
        kind: listItem.kind,
        checked: listItem.checked,
        depth,
      })
    }
  }
  return items.sort((a, b) =>
    a.date.localeCompare(b.date) ||
    (a.path ?? '').localeCompare(b.path ?? '') ||
    (a.line ?? -1) - (b.line ?? -1),
  )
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

export function buildWeekDays(
  dateKey: string,
): Array<{ key: string; day: number; month: number }> {
  const date = parseDateKey(dateKey)
  const monday = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() - ((date.getDay() + 6) % 7),
  )
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(
      monday.getFullYear(),
      monday.getMonth(),
      monday.getDate() + index,
    )
    return {
      key: formatDateKey(day),
      day: day.getDate(),
      month: day.getMonth(),
    }
  })
}

function groupItemsByDate(items: CalendarItem[]): Map<string, CalendarItem[]> {
  const result = new Map<string, CalendarItem[]>()
  for (const item of items) {
    const entries = result.get(item.date) ?? []
    entries.push(item)
    result.set(item.date, entries)
  }
  return result
}

export function collectCalendarDayContent(
  items: ReadonlyArray<CalendarItem>,
  date: string,
): CalendarDayContent {
  const entries = items.filter((item) => item.date === date)
  const sortItems = (left: CalendarItem, right: CalendarItem): number =>
    Number(left.checked === true) - Number(right.checked === true) ||
    left.text.localeCompare(right.text, 'zh-CN')
  return {
    reminders: entries
      .filter((item) =>
        isLocalListItem(item) || item.kind === 'external-reminder')
      .sort(sortItems),
    externalEvents: entries
      .filter((item) => item.kind === 'external-event')
      .sort(sortItems),
    files: entries
      .filter((item) => item.kind === 'file')
      .sort(sortItems),
  }
}

function createDaySection(
  title: string,
  items: ReadonlyArray<CalendarItem>,
  emptyText: string,
  openFile: (path: string) => void,
): HTMLElement {
  const section = document.createElement('section')
  section.className = 'calendar-view__day-section'
  const heading = document.createElement('h3')
  heading.className = 'calendar-view__day-section-title'
  heading.textContent = title
  const count = document.createElement('span')
  count.className = 'calendar-view__day-section-count'
  count.textContent = String(items.length)
  heading.appendChild(count)
  section.appendChild(heading)
  if (items.length === 0) {
    const empty = document.createElement('div')
    empty.className = 'calendar-view__day-empty'
    empty.textContent = emptyText
    section.appendChild(empty)
    return section
  }
  const list = document.createElement('div')
  list.className = 'calendar-view__day-list'
  for (const entry of items) {
    const item = document.createElement(entry.path ? 'button' : 'article')
    if (item instanceof HTMLButtonElement) item.type = 'button'
    item.className = 'calendar-view__day-item'
    item.classList.toggle(
      'calendar-view__day-item--checked',
      entry.checked === true,
    )
    item.classList.add(`calendar-view__day-item--${entry.kind}`)

    const badge = document.createElement('span')
    badge.className = 'calendar-view__day-item-badge'
    badge.textContent = dayItemLabel(entry)
    const text = document.createElement('span')
    text.className = 'calendar-view__day-item-text'
    text.textContent = entry.text
    item.append(badge, text)

    const details = dayItemDetails(entry)
    if (details) {
      const detail = document.createElement('span')
      detail.className = 'calendar-view__day-item-details'
      detail.textContent = details
      item.appendChild(detail)
    }
    if (entry.path)
      item.addEventListener('click', () => openFile(entry.path!))
    list.appendChild(item)
  }
  section.appendChild(list)
  return section
}

function dayItemLabel(item: CalendarItem): string {
  if (item.kind === 'external-event') return '外部日程'
  if (item.kind === 'external-reminder') return '外部提醒'
  if (item.kind === 'file') return '笔记'
  if (item.kind === 'task') return item.checked ? '已完成任务' : '任务'
  if (item.kind === 'bujo') return 'BuJo'
  return '列表'
}

function isLocalListItem(
  item: CalendarItem,
): item is CalendarItem & { kind: 'list' | 'task' | 'bujo' } {
  return item.kind === 'list' || item.kind === 'task' || item.kind === 'bujo'
}

function dayItemDetails(item: CalendarItem): string {
  if (item.details) return item.details
  if (!item.path) return ''
  return item.line === undefined
    ? item.path
    : `${item.path} · 第 ${item.line + 1} 行`
}

function calendarEventDates(event: RemoteCalendarEvent): string[] {
  const first = event.start.slice(0, 10)
  const end = event.end.slice(0, 10)
  const endsAtMidnight = event.end.slice(11, 19) === '00:00:00'
  const last = event.isAllDay || endsAtMidnight ? offsetDate(end, -1) : end
  if (last < first) return [first]
  const dates: string[] = []
  let current = first
  // 防止异常的远程数据生成无限或过大的日期范围。
  while (current <= last && dates.length < 3_660) {
    dates.push(current)
    current = offsetDate(current, 1)
  }
  return dates.length ? dates : [first]
}

function buildCalendarDay(
  dateKey: string,
): { key: string; day: number; month: number } {
  const date = parseDateKey(dateKey)
  return { key: dateKey, day: date.getDate(), month: date.getMonth() }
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

export function isDateOnlyFile(path: string, date: string): boolean {
  const name = basename(path)
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  return stem === date && normalizeDateKey(stem) !== null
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

function offsetDate(dateKey: string, offset: number): string {
  const date = parseDateKey(dateKey)
  date.setDate(date.getDate() + offset)
  return formatDateKey(date)
}

function parseDateKey(dateKey: string): Date {
  const [year, month, day] = dateKey.split('-').map(Number)
  return new Date(year, month - 1, day)
}

function isCalendarMode(value: unknown): value is CalendarMode {
  return value === 'day' || value === 'week' || value === 'month'
}

function formatMonthLabel(monthKey: string): string {
  const { year, month } = parseMonth(monthKey)
  return `${year} 年 ${month + 1} 月`
}

function formatWeekLabel(days: Array<{ key: string }>): string {
  const first = days[0].key
  const last = days.at(-1)?.key ?? first
  return `${first} — ${last}`
}

function todayKey(): string {
  return formatDateKey(new Date())
}

function formatDateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function parseStoredCalendarData(value: unknown): CalendarPluginData | null {
  if (!isRecord(value) || !Array.isArray(value.events)) return null
  const events = value.events.filter(isRemoteCalendarEvent)
  const hasReminderCache = Array.isArray(value.reminders)
  const reminders = Array.isArray(value.reminders)
    ? value.reminders.filter(isRemoteReminder)
    : []
  return {
    sourceUrl: typeof value.sourceUrl === 'string'
      ? value.sourceUrl
      : CalendarPlugin.SOURCE_URL,
    fetchedAt: hasReminderCache && typeof value.fetchedAt === 'number' && Number.isFinite(value.fetchedAt)
      ? value.fetchedAt
      : 0,
    responseTime: typeof value.responseTime === 'string' ? value.responseTime : undefined,
    events,
    reminders,
  }
}

function isRemoteReminder(value: unknown): value is RemoteReminder {
  if (!isRecord(value)) return false
  return typeof value.title === 'string' &&
    typeof value.due === 'string' && isIsoDateTime(value.due) &&
    typeof value.priority === 'string'
}

function isRemoteCalendarEvent(value: unknown): value is RemoteCalendarEvent {
  if (!isRecord(value)) return false
  return typeof value.title === 'string' &&
    typeof value.start === 'string' && isIsoDateTime(value.start) &&
    typeof value.end === 'string' && isIsoDateTime(value.end) &&
    typeof value.calendar === 'string' && typeof value.isAllDay === 'boolean'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isIsoDateTime(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    !Number.isNaN(Date.parse(value))
}

function formatDayLabel(dateKey: string): string {
  const date = parseDateKey(dateKey)
  const weekday = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][date.getDay()]
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日 · ${weekday}`
}

function isAllDayReminder(reminder: RemoteReminder): boolean {
  return reminder.due.slice(11, 19) === '00:00:00'
}

function formatEventRange(event: RemoteCalendarEvent): string {
  if (event.isAllDay) return `${event.start.slice(0, 10)} 全天`
  const startDate = event.start.slice(0, 10)
  const endDate = event.end.slice(0, 10)
  const start = `${startDate} ${event.start.slice(11, 16)}`
  const end = startDate === endDate
    ? event.end.slice(11, 16)
    : `${endDate} ${event.end.slice(11, 16)}`
  return `${start} — ${end}`
}

function formatSyncTime(timestamp: number): string {
  const date = new Date(timestamp)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}
