import { ItemView } from '../../components/ItemView.ts'
import type { FileExplorerApi } from '../core/file-explorer/fileExplorer.ts'
import type { WorkspaceLeaf } from '../../workspace/runtime.ts'
import type { TaskRecord } from '../tasks/taskQuery.ts'
import type { ProjectPluginApi, ProjectPluginChange } from './projectPlugin.ts'
import {
  filterProjects,
  type ProjectFilter,
  type ProjectRecord,
} from './projectQuery.ts'

const STATUS_OPTIONS = [
  ['active', '进行中'],
  ['planning', '计划中'],
  ['on-hold', '暂停'],
  ['completed', '已完成'],
  ['archived', '已归档'],
  ['candidate', '未配置候选'],
  ['all', '全部'],
] as const

export class ProjectView extends ItemView {
  private readonly api: ProjectPluginApi
  private summaryEl: HTMLElement | null = null
  private resultsEl: HTMLElement | null = null

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.contentEl.className = 'workspace-view-content project-view'
    this.api = this.app.getPluginApi<ProjectPluginApi>('projects')!
    const refresh = () => this.renderResults()
    this.register(this.app.metadataCache.on('changed', refresh))
    this.register(this.app.metadataCache.on('deleted', refresh))
    this.register(this.app.metadataCache.on('resolved', refresh))
    this.register(this.app.vault.on('structure-change', refresh))
    this.register(this.app.vault.on('entry-change', refresh))
    this.register(this.api.onChange((change) => this.onPluginChange(change)))
  }

  getViewType(): string {
    return 'projects'
  }

  getDisplayText(): string {
    return '项目'
  }

  onOpen(): void {
    this.render()
  }

  private onPluginChange(change: ProjectPluginChange): void {
    if (change === 'settings') this.render()
    else this.renderResults()
  }

  private render(): void {
    this.contentEl.replaceChildren()
    const header = document.createElement('header')
    header.className = 'project-view__header'
    const heading = document.createElement('div')
    const title = document.createElement('h2')
    title.textContent = '项目'
    const description = document.createElement('span')
    const roots = this.api.getData().roots
    description.textContent = roots.length
      ? `项目根目录：${roots.join('、')}`
      : '尚未配置项目根目录'
    heading.append(title, description)
    header.appendChild(heading)

    this.summaryEl = document.createElement('div')
    this.summaryEl.className = 'project-view__summary'
    this.resultsEl = document.createElement('div')
    this.resultsEl.className = 'project-view__results'
    this.contentEl.append(
      header,
      this.renderFilters(this.api.getData().filter),
      this.summaryEl,
      this.resultsEl,
    )
    this.renderResults()
  }

  private renderFilters(filter: ProjectFilter): HTMLElement {
    const panel = document.createElement('section')
    panel.className = 'project-view__filters'
    panel.append(
      selectControl('状态', filter.status, STATUS_OPTIONS, (status) =>
        this.patchFilter({ status: status as ProjectFilter['status'] })),
      inputControl('关键词', filter.query, '名称、目录或标签…', (query) =>
        this.patchFilter({ query })),
      inputControl('Area', filter.area, '例如 中日班级管理', (area) =>
        this.patchFilter({ area }), this.areaSuggestions()),
      inputControl('Tag', filter.tags.join(', '), '多个标签用逗号分隔', (value) =>
        this.patchFilter({ tags: splitTags(value) }), this.tagSuggestions()),
      selectControl('排序', filter.sort, [
        ['due', '截止日期最早'],
        ['due-desc', '截止日期最晚'],
        ['progress', '完成进度最高'],
        ['modified', '最近修改'],
        ['name', '项目名称'],
      ], (sort) => this.patchFilter({ sort: sort as ProjectFilter['sort'] })),
    )
    return panel
  }

  private renderResults(): void {
    if (!this.summaryEl || !this.resultsEl) return
    const collection = this.api.getCollection()
    const visible = filterProjects(collection.projects, this.api.getData().filter)
    const configured = collection.projects.filter((project) => project.configured).length
    const candidates = collection.projects.length - configured
    this.summaryEl.textContent = [
      `显示 ${visible.length} / ${collection.projects.length} 个项目`,
      `${configured} 个已配置`,
      `${candidates} 个候选`,
      `${collection.unassignedTasks.length} 个未归属任务`,
    ].join(' · ')
    this.resultsEl.replaceChildren()
    if (visible.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'project-view__empty'
      empty.textContent = '没有符合当前条件的项目'
      this.resultsEl.appendChild(empty)
    } else {
      const cards = document.createElement('div')
      cards.className = 'project-view__cards'
      cards.append(...visible.map((project) => this.renderProject(project)))
      this.resultsEl.appendChild(cards)
    }
    if (collection.unassignedTasks.length > 0)
      this.resultsEl.appendChild(this.renderUnassigned(collection.unassignedTasks))
  }

  private renderProject(project: ProjectRecord): HTMLElement {
    const article = document.createElement('article')
    article.className = 'project-view__card'
    const header = document.createElement('header')
    header.className = 'project-view__card-header'
    const title = document.createElement('button')
    title.type = 'button'
    title.className = 'project-view__project-name'
    title.textContent = project.name
    title.title = project.homePath ? '打开项目首页' : '在文件树中显示项目文件夹'
    title.addEventListener('click', () => void this.openProject(project))
    const badge = document.createElement('span')
    const status = project.configured ? project.status : 'candidate'
    badge.className = `project-view__status project-view__status--${status}`
    badge.textContent = statusLabel(status)
    header.append(title, badge)

    const facts = document.createElement('div')
    facts.className = 'project-view__facts'
    appendFact(facts, 'Area', project.area)
    appendFact(facts, '截止', formatDate(project.due))
    appendFact(facts, '修改', formatModified(project.modified))

    const progress = document.createElement('div')
    progress.className = 'project-view__progress'
    const progressLabel = document.createElement('span')
    progressLabel.textContent = project.tasks.length
      ? `${project.completedTasks}/${project.tasks.length} 个任务已完成`
      : '暂无任务'
    const track = document.createElement('span')
    track.className = 'project-view__progress-track'
    const bar = document.createElement('span')
    bar.className = 'project-view__progress-bar'
    bar.style.width = project.tasks.length
      ? `${project.completedTasks / project.tasks.length * 100}%`
      : '0%'
    track.appendChild(bar)
    progress.append(progressLabel, track)

    article.append(header, facts, progress)
    if (project.tags.length) {
      const tags = document.createElement('div')
      tags.className = 'project-view__tags'
      for (const tag of project.tags) {
        const chip = document.createElement('span')
        chip.textContent = `#${tag}`
        tags.appendChild(chip)
      }
      article.appendChild(tags)
    }
    const openTasks = project.tasks.filter((task) => !task.checked).slice(0, 3)
    if (openTasks.length) article.appendChild(this.renderTaskList(openTasks))
    if (!project.configured) {
      const hint = document.createElement('p')
      hint.className = 'project-view__candidate-hint'
      hint.textContent = '添加同名 Markdown、README.md，或在说明文件中声明 type: project。'
      article.appendChild(hint)
    }
    const footer = document.createElement('footer')
    footer.className = 'project-view__actions'
    if (project.homePath)
      footer.appendChild(actionButton('项目首页', () =>
        void this.app.workspace.openFile(project.homePath!)))
    if (project.folderPath)
      footer.appendChild(actionButton('文件夹', () =>
        void this.revealFolder(project.folderPath!)))
    article.appendChild(footer)
    return article
  }

  private renderTaskList(tasks: readonly TaskRecord[]): HTMLElement {
    const list = document.createElement('div')
    list.className = 'project-view__tasks'
    for (const task of tasks) {
      const button = document.createElement('button')
      button.type = 'button'
      button.title = `${task.path}:${task.line}`
      button.textContent = task.text
      button.addEventListener('click', () =>
        void this.app.workspace.openFile(task.path))
      list.appendChild(button)
    }
    return list
  }

  private renderUnassigned(tasks: readonly TaskRecord[]): HTMLElement {
    const details = document.createElement('details')
    details.className = 'project-view__unassigned'
    const summary = document.createElement('summary')
    summary.textContent = `未归属任务（${tasks.length}）`
    const list = this.renderTaskList(tasks.slice(0, 50))
    details.append(summary, list)
    if (tasks.length > 50) {
      const remainder = document.createElement('p')
      remainder.textContent = `这里只显示前 50 项，其余 ${tasks.length - 50} 项可在任务汇总中查看。`
      details.appendChild(remainder)
    }
    return details
  }

  private patchFilter(patch: Partial<ProjectFilter>): void {
    const current = this.api.getData().filter
    this.api.updateFilter({
      ...current,
      ...patch,
      tags: patch.tags ? [...patch.tags] : [...current.tags],
    })
  }

  private areaSuggestions(): string[] {
    return unique(this.api.getCollection().projects.flatMap((project) =>
      project.area ? [project.area] : []))
  }

  private tagSuggestions(): string[] {
    return unique(this.api.getCollection().projects.flatMap((project) => project.tags))
  }

  private async openProject(project: ProjectRecord): Promise<void> {
    if (project.homePath) await this.app.workspace.openFile(project.homePath)
    else if (project.folderPath) await this.revealFolder(project.folderPath)
  }

  private async revealFolder(path: string): Promise<void> {
    const explorer = this.app.getPluginApi<FileExplorerApi>('file-explorer')
    await explorer?.revealPath(path)
  }
}

function selectControl(
  label: string,
  value: string,
  options: readonly (readonly [string, string])[],
  onChange: (value: string) => void,
): HTMLElement {
  const control = controlShell(label)
  const select = document.createElement('select')
  for (const [optionValue, text] of options) {
    const option = document.createElement('option')
    option.value = optionValue
    option.textContent = text
    select.appendChild(option)
  }
  select.value = value
  select.addEventListener('change', () => onChange(select.value))
  control.appendChild(select)
  return control
}

function inputControl(
  label: string,
  value: string,
  placeholder: string,
  onChange: (value: string) => void,
  suggestions: readonly string[] = [],
): HTMLElement {
  const control = controlShell(label)
  const input = document.createElement('input')
  input.value = value
  input.placeholder = placeholder
  if (suggestions.length) {
    const list = document.createElement('datalist')
    list.id = `project-suggestions-${crypto.randomUUID()}`
    for (const suggestion of suggestions) {
      const option = document.createElement('option')
      option.value = suggestion
      list.appendChild(option)
    }
    input.setAttribute('list', list.id)
    control.append(input, list)
  } else control.appendChild(input)
  input.addEventListener('input', () => onChange(input.value))
  return control
}

function controlShell(label: string): HTMLElement {
  const control = document.createElement('label')
  control.className = 'project-view__control'
  const caption = document.createElement('span')
  caption.textContent = label
  control.appendChild(caption)
  return control
}

function appendFact(container: HTMLElement, label: string, value: string | null): void {
  if (!value) return
  const fact = document.createElement('span')
  fact.textContent = `${label}：${value}`
  container.appendChild(fact)
}

function actionButton(label: string, action: () => void): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = label
  button.addEventListener('click', action)
  return button
}

function statusLabel(status: ProjectRecord['status'] | 'candidate'): string {
  return STATUS_OPTIONS.find(([value]) => value === status)?.[1] ?? '计划中'
}

function formatDate(value: string | null): string | null {
  if (!value) return null
  return value
}

function formatModified(value: number): string | null {
  if (!value) return null
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(value))
}

function splitTags(value: string): string[] {
  return unique(value.split(/[，,\s]+/).map((tag) => tag.replace(/^#/, '').trim()))
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right, 'zh-CN'))
}
