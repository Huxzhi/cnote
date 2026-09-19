import { ItemView } from '../../components/ItemView.ts'
import { Menu } from '../../components/Menu.ts'
import { Notice } from '../../components/Notice.ts'
import { EditableFileView } from '../../components/FileView.ts'
import { TASK_STATUSES, changeTaskStatus, isOpenTask } from '../../lib/taskStatus.ts'
import { basename } from '../../vault/adapters/VaultAdapter.ts'
import type { WorkspaceLeaf } from '../../workspace/runtime.ts'
import type { TaskFilterPreset, TaskPluginData } from './taskData.ts'
import type { TaskPluginApi, TaskPluginChange } from './taskPlugin.ts'
import {
  collectTasks,
  fieldValue,
  filterTasks,
  paginateTasks,
  type TaskFilter,
  type TaskRecord,
} from './taskQuery.ts'

const TASK_PAGE_SIZE = 50

export class TaskView extends ItemView {
  private readonly api: TaskPluginApi
  private summaryEl: HTMLElement | null = null
  private resultsEl: HTMLElement | null = null
  private pagerEl: HTMLElement | null = null
  private page = 1
  private propertySuggestionRows: PropertySuggestionRow[] = []
  private pathSuggestion: InputSuggestionRow | null = null
  private tagSuggestion: InputSuggestionRow | null = null

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.contentEl.className = 'workspace-view-content task-view'
    this.api = this.app.getPluginApi<TaskPluginApi>('tasks')!
    const refreshMetadata = () => {
      if (!this.app.metadataCache.initialized) return
      if (!this.resultsEl) { this.render(); return }
      this.renderResults()
      this.refreshPropertySuggestions()
      this.refreshTagSuggestions()
    }
    this.register(this.app.metadataCache.on('changed', refreshMetadata))
    this.register(this.app.metadataCache.on('deleted', refreshMetadata))
    this.register(this.app.metadataCache.on('resolved', refreshMetadata))
    this.register(
      this.app.vault.on('structure-change', () =>
        this.refreshPathSuggestions()),
    )
    this.register(this.api.onChange((change) => this.onPluginChange(change)))
  }

  getViewType(): string {
    return 'tasks'
  }

  getDisplayText(): string {
    return '任务汇总'
  }

  getState(): unknown {
    return { presetId: this.api.getData().activePresetId }
  }

  setState(state: unknown): void {
    const presetId = (state as { presetId?: unknown } | null)?.presetId
    if (typeof presetId === 'string') this.api.selectPreset(presetId)
  }

  onOpen(): void {
    this.render()
  }

  private onPluginChange(change: TaskPluginChange): void {
    this.page = 1
    if (change === 'filter') this.renderResults()
    else {
      this.leaf.setViewData(this.getState())
      this.render()
    }
  }

  private render(): void {
    if (!this.app.metadataCache.initialized) { this.contentEl.textContent = '正在初始化索引…'; return }
    this.contentEl.replaceChildren()
    this.propertySuggestionRows = []
    this.pathSuggestion = null
    this.tagSuggestion = null
    const data = this.api.getData()
    const preset = activePreset(data)
    this.contentEl.append(
      this.renderHeader(data, preset),
      this.renderFilters(preset),
    )
    this.summaryEl = document.createElement('div')
    this.summaryEl.className = 'task-view__summary'
    this.resultsEl = document.createElement('div')
    this.resultsEl.className = 'task-view__results'
    this.pagerEl = document.createElement('nav')
    this.pagerEl.className = 'task-view__pager'
    this.pagerEl.setAttribute('aria-label', '任务分页')
    this.contentEl.append(this.summaryEl, this.resultsEl, this.pagerEl)
    this.renderResults()
  }

  private renderHeader(
    data: TaskPluginData,
    preset: TaskFilterPreset,
  ): HTMLElement {
    const header = document.createElement('header')
    header.className = 'task-view__header'
    const heading = document.createElement('div')
    heading.className = 'task-view__heading'
    const title = document.createElement('h2')
    title.textContent = '任务汇总'
    const description = document.createElement('span')
    description.textContent = '来自当前 Vault 的 MetadataCache'
    heading.append(title, description)

    const presets = document.createElement('div')
    presets.className = 'task-view__presets'
    const select = document.createElement('select')
    select.className = 'task-view__preset-select'
    select.title = '切换过滤方案'
    for (const candidate of data.presets) {
      const option = document.createElement('option')
      option.value = candidate.id
      option.textContent = candidate.name
      select.appendChild(option)
    }
    select.value = preset.id
    select.addEventListener('change', () => this.api.selectPreset(select.value))
    presets.append(
      select,
      actionButton('新建', '复制当前条件为新过滤方案', () => {
        const name = window.prompt('过滤方案名称', '新过滤')?.trim()
        if (name) this.api.createPreset(name)
      }),
      actionButton('重命名', '重命名当前过滤方案', () => {
        const name = window.prompt('过滤方案名称', preset.name)?.trim()
        if (name) this.api.renamePreset(preset.id, name)
      }),
      actionButton('删除', '删除当前过滤方案', () => {
        if (
          data.presets.length > 1 &&
          window.confirm(`删除过滤方案“${preset.name}”？`)
        ) this.api.deletePreset(preset.id)
      }, data.presets.length <= 1),
    )
    header.append(heading, presets)
    return header
  }

  private renderFilters(preset: TaskFilterPreset): HTMLElement {
    const filter = preset.filter
    const panel = document.createElement('section')
    panel.className = 'task-view__filters'
    panel.append(
      selectControl('完成状态', filter.completion, [
        ['open', '未完成'],
        ['completed', '已完成'],
        ['in-progress', '进行中 [/]'],
        ['cancelled', '已取消 [-]'],
        ['deferred', '已延迟 [>]'],
        ['migrated', '已迁移 [<]'],
        ['all', '全部'],
      ], (completion) => this.patchFilter(preset.id, {
        completion: completion as TaskFilter['completion'],
      })),
      inputControl('关键词', filter.query, '任务、标题或属性…', (query) =>
        this.patchFilter(preset.id, { query })),
      this.renderPathControl(preset.id, filter.path),
      this.renderTagControl(preset.id, filter.tags.join(', ')),
      selectControl('排序', filter.sort, [
        ['due', '截止日期最早优先'],
        ['due-desc', '截止日期最晚优先'],
        ['completion', '完成日期最早优先'],
        ['completion-desc', '完成日期最晚优先'],
        ['path', '文件和行号'],
      ], (sort) => this.patchFilter(preset.id, {
        sort: sort as TaskFilter['sort'],
      })),
    )

    const properties = document.createElement('div')
    properties.className = 'task-view__property-filters'
    const label = document.createElement('div')
    label.className = 'task-view__property-title'
    label.textContent = '属性条件（同时满足）'
    properties.appendChild(label)
    for (const [index, property] of filter.properties.entries()) {
      const row = document.createElement('div')
      row.className = 'task-view__property-row'
      const key = textInput(property.key, '属性，例如 area')
      const value = textInput(property.value, '值；留空表示存在该属性')
      const keyList = suggestionList(key)
      const valueList = suggestionList(value)
      const suggestions = { key, value, keyList, valueList }
      this.propertySuggestionRows.push(suggestions)
      this.updatePropertySuggestions(suggestions)
      key.addEventListener('input', () => {
        this.updatePropertySuggestions(suggestions)
        const current = this.currentFilter(preset.id)
        if (!current?.properties[index]) return
        const next = current.properties.map((item) => ({ ...item }))
        next[index].key = key.value
        this.patchFilter(preset.id, { properties: next })
      })
      value.addEventListener('input', () => {
        this.updatePropertySuggestions(suggestions)
        const current = this.currentFilter(preset.id)
        if (!current?.properties[index]) return
        const next = current.properties.map((item) => ({ ...item }))
        next[index].value = value.value
        this.patchFilter(preset.id, { properties: next })
      })
      row.append(
        key,
        keyList,
        value,
        valueList,
        actionButton('移除', '移除这个属性条件', () => {
          const current = this.currentFilter(preset.id)
          if (!current) return
          this.patchFilter(preset.id, {
            properties: current.properties.filter((_, itemIndex) => itemIndex !== index),
          })
          this.render()
        }),
      )
      properties.appendChild(row)
    }
    const add = actionButton('添加属性条件', '增加一个 key/value 过滤条件', () => {
      const current = this.currentFilter(preset.id)
      if (!current) return
      this.patchFilter(preset.id, {
        properties: [...current.properties, { key: '', value: '' }],
      })
      this.render()
    })
    add.classList.add('task-view__property-add')
    properties.appendChild(add)
    panel.appendChild(properties)
    return panel
  }

  private currentFilter(id: string): TaskFilter | null {
    return this.api.getData().presets.find((preset) => preset.id === id)?.filter ?? null
  }

  private patchFilter(id: string, patch: Partial<TaskFilter>): void {
    const current = this.currentFilter(id)
    if (!current) return
    this.api.updatePreset(id, { ...current, ...patch })
  }

  private renderPathControl(presetId: string, value: string): HTMLElement {
    const label = document.createElement('label')
    label.className = 'task-view__control'
    const title = document.createElement('span')
    title.textContent = '文件或路径'
    const input = textInput(value, '选择文件或文件夹…')
    const list = suggestionList(input)
    this.pathSuggestion = { input, list }
    this.refreshPathSuggestions()
    input.addEventListener('input', () => {
      this.refreshPathSuggestions()
      this.patchFilter(presetId, { path: input.value })
    })
    label.append(title, input, list)
    return label
  }

  private refreshPathSuggestions(): void {
    if (!this.pathSuggestion) return
    const input = this.pathSuggestion.input.value.replaceAll('\\', '/')
    const separator = input.lastIndexOf('/')
    const parentPath = separator >= 0 ? input.slice(0, separator) : ''
    const query = separator >= 0 ? input.slice(separator + 1) : input
    const normalizedQuery = query.trim().toLocaleLowerCase()
    const values = this.app.vault.getChildren(parentPath)
      .filter((entry) =>
        !normalizedQuery || entry.name.toLocaleLowerCase().includes(normalizedQuery))
      .map((entry) => entry.kind === 'folder' ? `${entry.path}/` : entry.path)
      .sort((left, right) => left.localeCompare(right, 'zh-CN'))
    setSuggestionOptions(
      this.pathSuggestion.list,
      values,
      '',
    )
  }

  private renderTagControl(presetId: string, value: string): HTMLElement {
    const label = document.createElement('label')
    label.className = 'task-view__control'
    const title = document.createElement('span')
    title.textContent = '标签'
    const input = textInput(value, '输入或选择多个标签…')
    const list = suggestionList(input)
    this.tagSuggestion = { input, list }
    this.refreshTagSuggestions()
    input.addEventListener('input', () => {
      this.refreshTagSuggestions()
      this.patchFilter(presetId, { tags: splitTags(input.value) })
    })
    label.append(title, input, list)
    return label
  }

  private refreshTagSuggestions(): void {
    if (!this.app.metadataCache.initialized) return
    if (!this.tagSuggestion) return
    setTagSuggestionOptions(
      this.tagSuggestion.list,
      this.app.metadataCache.getTags(),
      this.tagSuggestion.input.value,
    )
  }

  private refreshPropertySuggestions(): void {
    if (!this.app.metadataCache.initialized) return
    for (const row of this.propertySuggestionRows)
      this.updatePropertySuggestions(row)
  }

  private updatePropertySuggestions(row: PropertySuggestionRow): void {
    setSuggestionOptions(
      row.keyList,
      this.app.metadataCache.getPropertyKeys(),
      row.key.value,
    )
    setSuggestionOptions(
      row.valueList,
      this.app.metadataCache.getPropertyValues(row.key.value),
      row.value.value,
    )
  }

  private renderResults(): void {
    if (!this.app.metadataCache.initialized) return
    if (!this.summaryEl || !this.resultsEl || !this.pagerEl) return
    const data = this.api.getData()
    const preset = activePreset(data)
    const allTasks = collectTasks(this.app.metadataCache.values())
    const tasks = filterTasks(allTasks, preset.filter)
    const paged = paginateTasks(tasks, this.page, TASK_PAGE_SIZE)
    this.page = paged.page
    const open = tasks.filter(isOpenTask).length
    const completed = tasks.filter(task => task.checked).length
    const cancelled = tasks.filter(task => task.status === '-').length
    const migrated = tasks.filter(task => task.status === '<').length
    this.summaryEl.textContent = `${tasks.length} 项 · ${open} 项未完成 · ${completed} 项已完成 · ${cancelled} 项已取消 · ${migrated} 项已迁移${
      paged.pageCount > 1 ? ` · 当前 ${paged.first}–${paged.last}` : ''
    }`
    this.resultsEl.replaceChildren()
    this.pagerEl.replaceChildren()
    if (tasks.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'task-view__empty'
      empty.textContent = allTasks.length === 0
        ? '当前 Vault 中还没有 Markdown 任务。'
        : '没有任务符合当前过滤方案。'
      this.resultsEl.appendChild(empty)
      return
    }
    for (const task of paged.items)
      this.resultsEl.appendChild(this.renderTask(task))
    if (paged.pageCount > 1) this.renderPager(paged.page, paged.pageCount)
  }

  private renderPager(page: number, pageCount: number): void {
    if (!this.pagerEl) return
    const previous = actionButton('上一页', '查看上一页任务', () =>
      this.turnPage(page - 1), page <= 1)
    const indicator = document.createElement('span')
    indicator.className = 'task-view__page-indicator'
    indicator.textContent = `第 ${page} / ${pageCount} 页`
    const next = actionButton('下一页', '查看下一页任务', () =>
      this.turnPage(page + 1), page >= pageCount)
    this.pagerEl.append(previous, indicator, next)
  }

  private turnPage(page: number): void {
    if (page === this.page) return
    this.page = page
    this.renderResults()
    requestAnimationFrame(() => {
      const top = Math.max(0, (this.summaryEl?.offsetTop ?? 0) - 12)
      this.contentEl.scrollTo({ top, behavior: 'smooth' })
    })
  }

  private renderTask(task: TaskRecord): HTMLElement {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'task-view__task'
    button.classList.toggle('task-view__task--completed', task.checked)
    button.classList.toggle('task-view__task--cancelled', task.status === '-')
    button.classList.toggle('task-view__task--migrated', task.status === '<')
    button.title = `${task.path}:${task.line + 1}`
    button.addEventListener('click', () => {
      void this.app.workspace.openFile(task.path)
    })
    const showMenu = (position: { x: number; y: number }) => {
      const menu = new Menu()
      for (const status of TASK_STATUSES) {
        menu.addItem(item => item.setTitle(status.label)
          .setChecked(status.marker === (task.checked ? 'x' : task.status))
          .onClick(() => this.setTaskStatus(task, status.marker)))
      }
      menu.showAtPosition(position)
    }
    button.addEventListener('contextmenu', event => {
      event.preventDefault(); event.stopPropagation()
      const rect = button.getBoundingClientRect()
      showMenu({ x: event.clientX || rect.left, y: event.clientY || rect.bottom })
    })
    button.addEventListener('keydown', event => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
      event.preventDefault()
      const rect = button.getBoundingClientRect()
      showMenu({ x: rect.left, y: rect.bottom })
    })

    const checkbox = document.createElement('span')
    checkbox.className = 'task-view__checkbox'
    checkbox.textContent = task.checked ? '✓' : task.status && task.status !== ' '
      ? task.status
      : ''
    const body = document.createElement('span')
    body.className = 'task-view__task-body'
    const text = document.createElement('span')
    text.className = 'task-view__task-text'
    text.textContent = task.text || '空任务'
    const location = document.createElement('span')
    location.className = 'task-view__task-location'
    location.textContent = `${basename(task.path).replace(/\.md$/i, '')} · 第 ${task.line + 1} 行${
      task.heading ? ` · ${task.heading}` : ''
    }`
    body.append(text, location)

    const details = document.createElement('span')
    details.className = 'task-view__task-details'
    const due = fieldValue(task.fields, 'due')
    if (due) details.appendChild(chip(`截止 ${due}`, due < todayKey() && isOpenTask(task)))
    if (task.status && ![' ', 'x', 'X'].includes(task.status)) {
      details.appendChild(chip(TASK_STATUSES.find(status => status.marker === task.status)?.label ?? `[${task.status}]`))
    }
    for (const tag of task.tags) details.appendChild(chip(`#${tag}`))
    for (const [key, value] of Object.entries(task.fields)) {
      if (key.toLocaleLowerCase() === 'due') continue
      details.appendChild(chip(`${key}: ${value}`))
    }
    button.append(checkbox, body)
    if (details.childElementCount > 0) button.appendChild(details)
    return button
  }

  private async setTaskStatus(task: TaskRecord, marker: string): Promise<void> {
    if (task.status === marker || (task.checked && marker === 'x')) return
    const assertSaved = () => {
      if (this.app.workspace.listViewInstances().some(view => view instanceof EditableFileView && view.file === task.path && !view.canReplaceContent()))
        throw new Error('源笔记有未保存内容或保存冲突，请先保存后再修改任务状态')
    }
    try {
      assertSaved()
      const snapshot = await this.app.vault.readTextSnapshot(task.path)
      const content = changeTaskStatus(snapshot.content, task, marker)
      assertSaved()
      const hash = await this.app.vault.writeText(task.path, content, { expectedContentHash: snapshot.contentHash })
      await this.app.metadataCache.acceptFileContent(task.path, content, hash)
      this.renderResults()
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error))
    }
  }
}

function activePreset(data: TaskPluginData): TaskFilterPreset {
  return data.presets.find((preset) => preset.id === data.activePresetId) ??
    data.presets[0]
}

function actionButton(
  text: string,
  title: string,
  action: () => void,
  disabled = false,
): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'task-view__action'
  button.textContent = text
  button.title = title
  button.disabled = disabled
  button.addEventListener('click', action)
  return button
}

function inputControl(
  labelText: string,
  value: string,
  placeholder: string,
  update: (value: string) => void,
): HTMLElement {
  const label = document.createElement('label')
  label.className = 'task-view__control'
  const title = document.createElement('span')
  title.textContent = labelText
  const input = textInput(value, placeholder)
  input.addEventListener('input', () => update(input.value))
  label.append(title, input)
  return label
}

function selectControl(
  labelText: string,
  value: string,
  options: ReadonlyArray<readonly [string, string]>,
  update: (value: string) => void,
): HTMLElement {
  const label = document.createElement('label')
  label.className = 'task-view__control'
  const title = document.createElement('span')
  title.textContent = labelText
  const select = document.createElement('select')
  select.setAttribute('aria-label', labelText)
  for (const [optionValue, optionText] of options) {
    const option = document.createElement('option')
    option.value = optionValue
    option.textContent = optionText
    select.appendChild(option)
  }
  select.value = value
  select.addEventListener('change', () => update(select.value))
  label.append(title, select)
  return label
}

function textInput(value: string, placeholder: string): HTMLInputElement {
  const input = document.createElement('input')
  input.type = 'text'
  input.value = value
  input.placeholder = placeholder
  input.autocomplete = 'off'
  input.spellcheck = false
  return input
}

interface PropertySuggestionRow {
  key: HTMLInputElement
  value: HTMLInputElement
  keyList: HTMLDataListElement
  valueList: HTMLDataListElement
}

interface InputSuggestionRow {
  input: HTMLInputElement
  list: HTMLDataListElement
}

let suggestionListId = 0

function suggestionList(input: HTMLInputElement): HTMLDataListElement {
  const list = document.createElement('datalist')
  list.id = `task-property-suggestions-${++suggestionListId}`
  input.setAttribute('list', list.id)
  return list
}

function setSuggestionOptions(
  list: HTMLDataListElement,
  values: readonly string[],
  query: string,
): void {
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const matches = values
    .filter((value) =>
      !normalizedQuery || value.toLocaleLowerCase().includes(normalizedQuery))
    .slice(0, 100)
  list.replaceChildren(...matches.map((value) => {
    const option = document.createElement('option')
    option.value = value
    return option
  }))
}

function setTagSuggestionOptions(
  list: HTMLDataListElement,
  tags: readonly string[],
  inputValue: string,
): void {
  const context = /^(.*(?:[，,\s]))([^，,\s]*)$/.exec(inputValue)
  const inputPrefix = context?.[1] ?? ''
  const token = context?.[2] ?? inputValue
  const rawTag = token.trim().replace(/^#/, '')
  const separator = rawTag.lastIndexOf('/')
  const parentTag = separator >= 0 ? rawTag.slice(0, separator) : ''
  const tagPrefix = parentTag ? `${parentTag}/` : ''
  const query = separator >= 0 ? rawTag.slice(separator + 1) : rawTag
  const normalizedPrefix = tagPrefix.toLocaleLowerCase()
  const normalizedQuery = query.toLocaleLowerCase()
  const marker = token.trimStart().startsWith('#') || !token.trim() ? '#' : ''
  const matches = tags
    .filter((tag) => {
      const normalizedTag = tag.toLocaleLowerCase()
      if (!normalizedTag.startsWith(normalizedPrefix)) return false
      const remainder = tag.slice(tagPrefix.length)
      return !remainder.includes('/') &&
        (!normalizedQuery || remainder.toLocaleLowerCase().includes(normalizedQuery))
    })
    .slice(0, 100)
  list.replaceChildren(...matches.map((tag) => {
    const option = document.createElement('option')
    option.value = `${inputPrefix}${marker}${tag}`
    option.label = `#${tag}`
    return option
  }))
}

function splitTags(value: string): string[] {
  return [...new Set(
    value.split(/[，,\s]+/).map((tag) => tag.trim().replace(/^#/, '')).filter(Boolean),
  )]
}

function chip(text: string, overdue = false): HTMLElement {
  const span = document.createElement('span')
  span.className = 'task-view__chip'
  span.classList.toggle('task-view__chip--overdue', overdue)
  span.textContent = text
  return span
}

function todayKey(): string {
  const date = new Date()
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}
