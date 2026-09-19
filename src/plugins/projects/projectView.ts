import { ItemView } from '../../components/ItemView.ts'
import type { FileExplorerApi } from '../core/file-explorer/fileExplorer.ts'
import type { WorkspaceLeaf } from '../../workspace/runtime.ts'
import {
  fieldValue,
  type TaskRecord,
} from '../tasks/taskQuery.ts'
import type { ProjectPluginApi, ProjectPluginChange } from './projectPlugin.ts'
import {
  findProjectCodeFolders,
  isPathInsideFolder,
  isProjectCodeFile,
  isProjectMarkdownFile,
} from './projectCodeFiles.ts'
import {
  filterProjects,
  type ProjectMemberFile,
  type ProjectMention,
  type ProjectFilter,
  type ProjectRecord,
} from './projectQuery.ts'

type ProjectDetailTab = 'files' | 'tasks' | 'mentions'

interface ProjectViewState {
  selectedProjectId: string | null
  detailTab: ProjectDetailTab
}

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
  private selectedProjectId: string | null = null
  private detailTab: ProjectDetailTab = 'files'

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.contentEl.className = 'workspace-view-content project-view'
    this.api = this.app.getPluginApi<ProjectPluginApi>('projects')!
    const refresh = () => this.refresh()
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

  getState(): ProjectViewState {
    return {
      selectedProjectId: this.selectedProjectId,
      detailTab: this.detailTab,
    }
  }

  setState(state: unknown): void {
    const candidate = state as Partial<ProjectViewState> | null
    this.selectedProjectId = typeof candidate?.selectedProjectId === 'string'
      ? candidate.selectedProjectId
      : null
    this.detailTab = isDetailTab(candidate?.detailTab)
      ? candidate.detailTab
      : 'files'
  }

  onOpen(): void {
    this.render()
  }

  private onPluginChange(change: ProjectPluginChange): void {
    if (change === 'settings' || change === 'device-settings' || this.selectedProjectId)
      this.render()
    else this.renderResults()
  }

  private render(): void {
    if (!this.app.metadataCache.initialized) { this.contentEl.textContent = '正在初始化索引…'; return }
    const collection = this.api.getCollection()
    if (this.selectedProjectId) {
      const project = collection.projects.find((candidate) =>
        candidate.id === this.selectedProjectId)
      if (project) {
        this.renderDetail(project)
        return
      }
      this.selectedProjectId = null
      this.persistViewState()
    }
    this.renderOverview(collection)
  }

  private renderOverview(collection = this.api.getCollection()): void {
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
    this.renderResults(collection)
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

  private renderResults(collection = this.api.getCollection()): void {
    if (!this.summaryEl || !this.resultsEl) return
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
    title.title = '查看项目详情'
    title.addEventListener('click', () => this.selectProject(project))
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
    footer.appendChild(actionButton('查看详情', () => this.selectProject(project)))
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

  private refresh(): void {
    if (!this.app.metadataCache.initialized) return
    if (!this.resultsEl) { this.render(); return }
    if (this.selectedProjectId) this.render()
    else this.renderResults()
  }

  private selectProject(project: ProjectRecord): void {
    this.selectedProjectId = project.id
    this.detailTab = 'files'
    this.persistViewState()
    this.renderDetail(project)
  }

  private showOverview(): void {
    this.selectedProjectId = null
    this.persistViewState()
    this.renderOverview()
  }

  private selectDetailTab(tab: ProjectDetailTab, project: ProjectRecord): void {
    if (tab === this.detailTab) return
    this.detailTab = tab
    this.persistViewState()
    this.renderDetail(project)
  }

  private persistViewState(): void {
    this.leaf.setViewData(this.getState())
  }

  private renderDetail(project: ProjectRecord): void {
    this.summaryEl = null
    this.resultsEl = null
    this.contentEl.replaceChildren()
    const header = document.createElement('header')
    header.className = 'project-view__detail-header'
    const back = document.createElement('button')
    back.type = 'button'
    back.className = 'project-view__back'
    back.textContent = '← 所有项目'
    back.addEventListener('click', () => this.showOverview())
    const titleRow = document.createElement('div')
    titleRow.className = 'project-view__detail-title'
    const title = document.createElement('h2')
    title.textContent = project.name
    const status = project.configured ? project.status : 'candidate'
    const badge = document.createElement('span')
    badge.className = `project-view__status project-view__status--${status}`
    badge.textContent = statusLabel(status)
    titleRow.append(title, badge)
    const facts = document.createElement('div')
    facts.className = 'project-view__detail-facts'
    appendFact(facts, 'Area', project.area)
    appendFact(facts, '截止', formatDate(project.due))
    appendFact(facts, '任务', `${project.completedTasks}/${project.tasks.length} 已完成`)
    appendFact(facts, '修改', formatModified(project.modified))
    const tabs = document.createElement('nav')
    tabs.className = 'project-view__detail-tabs'
    tabs.setAttribute('aria-label', '项目内容分类')
    tabs.append(
      this.detailTabButton('files', `项目文件 ${project.files.length}`, project),
      this.detailTabButton('tasks', `项目任务 ${project.tasks.length}`, project),
      this.detailTabButton('mentions', `相关提及 ${project.mentions.length}`, project),
    )
    header.append(back, titleRow, facts, tabs)
    const content = document.createElement('section')
    content.className = 'project-view__detail-content'
    if (this.detailTab === 'files') content.appendChild(this.renderProjectFiles(project))
    else if (this.detailTab === 'tasks') content.appendChild(this.renderProjectTasks(project))
    else content.appendChild(this.renderProjectMentions(project))
    this.contentEl.append(header, content)
  }

  private detailTabButton(
    tab: ProjectDetailTab,
    label: string,
    project: ProjectRecord,
  ): HTMLButtonElement {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    button.className = 'project-view__detail-tab'
    button.setAttribute('aria-current', String(this.detailTab === tab))
    button.addEventListener('click', () => this.selectDetailTab(tab, project))
    return button
  }

  private renderProjectFiles(project: ProjectRecord): HTMLElement {
    const section = detailSection('项目文件', '项目首页、文件夹成员和显式归属文件')
    const list = detailList()
    const codeFolders = project.folderPath
      ? findProjectCodeFolders(project.files, project.folderPath)
      : []
    const codePaths = new Set(codeFolders.flatMap((folder) =>
      folder.files
        .filter((file) =>
          file.path !== project.homePath && !isProjectMarkdownFile(file.path))
        .map((file) => file.path)))
    const looseCodeFiles = project.folderPath
      ? project.files.filter((file) =>
          file.path !== project.homePath &&
          !codePaths.has(file.path) &&
          isPathInsideFolder(file.path, project.folderPath!) &&
          isProjectCodeFile(file.path))
      : []
    const markdownFiles = project.files.filter((file) =>
      isProjectMarkdownFile(file.path))
    for (const file of markdownFiles) list.appendChild(this.projectFileRow(file))
    for (const folder of codeFolders) {
      const files = folder.files.filter((file) =>
        file.path !== project.homePath && !isProjectMarkdownFile(file.path))
      if (files.length) list.appendChild(this.projectCodeGroup(
        files,
        folder.path,
        folder.languages,
      ))
    }
    if (looseCodeFiles.length && project.folderPath) {
      list.appendChild(this.projectCodeGroup(
        looseCodeFiles,
        project.folderPath,
        [],
        '其他代码文件',
      ))
      for (const file of looseCodeFiles) codePaths.add(file.path)
    }
    for (const file of project.files.filter((file) =>
      !isProjectMarkdownFile(file.path) && !codePaths.has(file.path)))
      list.appendChild(this.projectFileRow(file))
    section.appendChild(project.files.length ? list : detailEmpty('暂无项目文件'))
    return section
  }

  private projectCodeGroup(
    files: readonly ProjectMemberFile[],
    folderPath: string,
    languages: readonly string[],
    fallbackLabel?: string,
  ): HTMLElement {
    const details = document.createElement('details')
    details.className = 'project-view__code-group'
    const summary = document.createElement('summary')
    const label = document.createElement('span')
    label.className = 'project-view__code-title'
    if (languages.length) {
      for (const language of languages) {
        const badge = document.createElement('span')
        badge.className = `project-view__code-language project-view__code-language--${codeLanguageClass(language)}`
        badge.textContent = language
        label.appendChild(badge)
      }
      const folder = document.createElement('span')
      folder.className = 'project-view__code-folder-name'
      folder.textContent = displayPathName(folderPath)
      label.appendChild(folder)
    } else label.textContent = fallbackLabel ?? `代码 · ${displayPathName(folderPath)}`
    const count = document.createElement('span')
    count.textContent = `${files.length} 个文件，默认隐藏`
    summary.append(label, count)
    const body = document.createElement('div')
    body.className = 'project-view__code-group-body'
    const path = document.createElement('span')
    path.className = 'project-view__detail-row-meta'
    path.textContent = folderPath
    const actions = document.createElement('div')
    actions.className = 'project-view__code-actions'
    actions.append(
      actionButton('在 Cnote 文件树定位', () => void this.revealFolder(folderPath)),
      actionButton('在 VS Code 打开', () => {
        this.api.openFolderInVsCode(folderPath)
      }),
    )
    body.append(path, actions)
    details.append(summary, body)
    return details
  }

  private projectFileRow(file: ProjectMemberFile): HTMLElement {
    const row = detailRow(() => void this.app.workspace.openFile(file.path))
    const body = document.createElement('span')
    body.className = 'project-view__detail-row-body'
    const name = document.createElement('span')
    name.className = 'project-view__detail-row-name'
    name.textContent = file.name
    const source = document.createElement('span')
    source.className = 'project-view__detail-kind'
    source.textContent = fileSourceLabel(file.source)
    name.appendChild(source)
    const path = document.createElement('span')
    path.className = 'project-view__detail-row-meta'
    path.textContent = file.path
    body.append(name, path)
    row.append(body, detailDate(formatModified(file.modified)))
    return row
  }

  private renderProjectTasks(project: ProjectRecord): HTMLElement {
    const section = detailSection('项目任务', '未完成优先，再按截止日期排序')
    const tasks = [...project.tasks].sort(compareProjectTasks)
    const list = detailList()
    for (const task of tasks) {
      const row = detailRow(() => void this.app.workspace.openFile(task.path))
      row.classList.toggle('project-view__detail-row--completed', task.checked)
      const body = document.createElement('span')
      body.className = 'project-view__detail-row-body'
      const name = document.createElement('span')
      name.className = 'project-view__detail-task-name'
      const check = document.createElement('span')
      check.className = 'project-view__detail-check'
      check.textContent = task.checked ? '✓' : ''
      const text = document.createElement('span')
      text.textContent = task.text
      name.append(check, text)
      const location = document.createElement('span')
      location.className = 'project-view__detail-row-meta'
      location.textContent = `${task.path} · 第 ${task.line} 行`
      body.append(name, location)
      const due = fieldValue(task.fields, 'due')
      row.append(body, detailDate(due ? `截止 ${due}` : null))
      list.appendChild(row)
    }
    section.appendChild(tasks.length ? list : detailEmpty('暂无项目任务'))
    return section
  }

  private renderProjectMentions(project: ProjectRecord): HTMLElement {
    const section = detailSection('相关提及', '仅直接正向链接、反向链接和日记动态')
    const list = detailList()
    for (const mention of project.mentions)
      list.appendChild(this.projectMentionRow(mention))
    section.appendChild(project.mentions.length ? list : detailEmpty('暂无相关提及'))
    return section
  }

  private projectMentionRow(mention: ProjectMention): HTMLElement {
    const row = detailRow(() => void this.app.workspace.openFile(mention.openPath))
    const body = document.createElement('span')
    body.className = 'project-view__detail-row-body'
    const source = document.createElement('span')
    source.className = 'project-view__detail-mention-source'
    source.textContent = mentionLabel(mention)
    const context = document.createElement('span')
    context.className = 'project-view__detail-context'
    context.textContent = mention.context.line
    body.append(source, context)
    row.append(body, detailDate(formatModified(mention.modified)))
    return row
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

function isDetailTab(value: unknown): value is ProjectDetailTab {
  return value === 'files' || value === 'tasks' || value === 'mentions'
}

function detailSection(titleText: string, noteText: string): HTMLElement {
  const section = document.createElement('section')
  section.className = 'project-view__detail-section'
  const header = document.createElement('header')
  header.className = 'project-view__detail-section-header'
  const title = document.createElement('h3')
  title.textContent = titleText
  const note = document.createElement('span')
  note.textContent = noteText
  header.append(title, note)
  section.appendChild(header)
  return section
}

function detailList(): HTMLElement {
  const list = document.createElement('div')
  list.className = 'project-view__detail-list'
  return list
}

function detailRow(action: () => void): HTMLButtonElement {
  const row = document.createElement('button')
  row.type = 'button'
  row.className = 'project-view__detail-row'
  row.addEventListener('click', action)
  return row
}

function detailDate(value: string | null): HTMLElement {
  const date = document.createElement('span')
  date.className = 'project-view__detail-date'
  date.textContent = value ?? ''
  return date
}

function detailEmpty(message: string): HTMLElement {
  const empty = document.createElement('div')
  empty.className = 'project-view__empty'
  empty.textContent = message
  return empty
}

function fileSourceLabel(source: ProjectMemberFile['source']): string {
  if (source === 'home') return '项目首页'
  if (source === 'explicit') return '显式归属'
  return '项目文件夹'
}

function mentionLabel(mention: ProjectMention): string {
  const source = displayPathName(mention.sourcePath)
  if (mention.kind === 'daily') return `${source} · 日记动态`
  if (mention.kind === 'incoming') return `${source} · 反向链接`
  return `${source} → ${displayPathName(mention.targetPath)} · 正向链接`
}

function displayPathName(path: string): string {
  const name = path.split('/').at(-1) ?? path
  return name.replace(/\.md$/i, '')
}

function codeLanguageClass(language: string): string {
  if (language === 'Python') return 'python'
  if (language === 'C/C++') return 'native'
  if (language === 'Java' || language === 'Kotlin' || language === 'Java/Kotlin')
    return 'jvm'
  if (language === 'JavaScript/TypeScript') return 'javascript'
  if (language === 'Go') return 'go'
  if (language === 'Rust') return 'rust'
  if (language === '.NET') return 'dotnet'
  if (language === 'PHP') return 'php'
  if (language === 'Ruby') return 'ruby'
  return 'other'
}

function compareProjectTasks(left: TaskRecord, right: TaskRecord): number {
  if (left.checked !== right.checked) return left.checked ? 1 : -1
  const leftDue = taskDue(left)
  const rightDue = taskDue(right)
  if (leftDue !== null && rightDue !== null && leftDue !== rightDue)
    return leftDue - rightDue
  if (leftDue !== null) return -1
  if (rightDue !== null) return 1
  return left.path.localeCompare(right.path) || left.line - right.line
}

function taskDue(task: TaskRecord): number | null {
  const due = fieldValue(task.fields, 'due')?.trim()
  if (!due || !/^\d{4}-\d{2}-\d{2}$/.test(due)) return null
  const timestamp = Date.parse(`${due}T00:00:00Z`)
  return Number.isFinite(timestamp) ? timestamp : null
}
