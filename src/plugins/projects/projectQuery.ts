import type { CachedMetadata } from '../../metadata/metadataCache.ts'
import {
  dateFromFilePrefix,
  normalizeDateKey,
} from '../../metadata/fileDate.ts'
import type { WikiLinkContext } from '../../metadata/types.ts'
import {
  basename,
  dirname,
} from '../../vault/adapters/VaultAdapter.ts'
import {
  collectTasks,
  fieldValue,
  type TaskRecord,
} from '../tasks/taskQuery.ts'

export const PROJECT_STATUSES = [
  'active',
  'planning',
  'on-hold',
  'completed',
  'archived',
] as const

export type ProjectStatus = typeof PROJECT_STATUSES[number]
export type ProjectStatusFilter = ProjectStatus | 'candidate' | 'all'
export type ProjectSort = 'due' | 'due-desc' | 'progress' | 'modified' | 'name'

export interface ProjectStatusSettings {
  key: string
  values: Record<ProjectStatus, string>
}

export const DEFAULT_PROJECT_STATUS_SETTINGS: ProjectStatusSettings = {
  key: 'status',
  values: {
    active: 'active',
    planning: 'planning',
    'on-hold': 'on-hold',
    completed: 'completed',
    archived: 'archived',
  },
}

export interface ProjectFilter {
  status: ProjectStatusFilter
  query: string
  tags: string[]
  area: string
  sort: ProjectSort
}

export interface ProjectSourceFolder {
  path: string
  name: string
}

export interface ProjectSourceEntry {
  path: string
  mtime: number
  kind: 'file' | 'folder'
}

export type ProjectSourceFile = Pick<
  CachedMetadata,
  'path' | 'frontmatter' | 'links' | 'tags' | 'lists'
>

export type ProjectFileSource = 'home' | 'folder' | 'explicit'

export interface ProjectMemberFile {
  path: string
  name: string
  source: ProjectFileSource
  modified: number
}

export type ProjectMentionKind = 'outgoing' | 'incoming' | 'daily'

export interface ProjectMention {
  id: string
  sourcePath: string
  targetPath: string
  openPath: string
  kind: ProjectMentionKind
  context: WikiLinkContext
  modified: number
}

export interface ProjectRecord {
  id: string
  name: string
  folderPath: string | null
  homePath: string | null
  configured: boolean
  status: ProjectStatus | null
  area: string | null
  tags: string[]
  due: string | null
  modified: number
  files: ProjectMemberFile[]
  tasks: TaskRecord[]
  mentions: ProjectMention[]
  openTasks: number
  completedTasks: number
}

export interface ProjectCollection {
  projects: ProjectRecord[]
  unassignedTasks: TaskRecord[]
}

export interface CollectProjectsOptions {
  roots: readonly string[]
  status: ProjectStatusSettings
  folders: readonly ProjectSourceFolder[]
  entries: readonly ProjectSourceEntry[]
  files: readonly ProjectSourceFile[]
  resolveLink?: (target: string, sourcePath?: string) => string | null
}

/** Build the complete project view without retaining a private index. */
export function collectProjects(
  options: CollectProjectsOptions,
): ProjectCollection {
  const roots = new Set(options.roots.map(normalizePath).filter(Boolean))
  const files = [...options.files].sort((left, right) =>
    left.path.localeCompare(right.path))
  const candidates = options.folders
    .filter((folder) => roots.has(dirname(folder.path)))
    .sort((left, right) => left.path.localeCompare(right.path))
  const claimedHomes = new Set<string>()
  const projects = candidates.map((folder) => {
    const home = findCandidateHome(folder, files)
    if (home) claimedHomes.add(home.path)
    return createProject(folder, home, options.entries, options.status)
  })

  // An explicit project note remains discoverable outside configured roots.
  for (const file of files) {
    if (
      claimedHomes.has(file.path) ||
      candidates.some((folder) => isInside(file.path, folder.path)) ||
      !isProjectFile(file)
    ) continue
    projects.push(createProject(null, file, options.entries, options.status))
  }

  assignProjectFiles(projects, files, options.entries, options.resolveLink)

  const tasks = collectTasks(files)
  const unassignedTasks: TaskRecord[] = []
  const tasksByProject = new Map(projects.map((project) => [project.id, [] as TaskRecord[]]))
  for (const task of tasks) {
    const project = projectForTask(task, projects, options.resolveLink)
    if (!project) unassignedTasks.push(task)
    else tasksByProject.get(project.id)!.push(task)
  }
  for (const project of projects) {
    project.tasks = tasksByProject.get(project.id) ?? []
    project.openTasks = project.tasks.filter((task) => !task.checked).length
    project.completedTasks = project.tasks.length - project.openTasks
  }
  collectProjectMentions(projects, files, options.entries, options.resolveLink)
  return {
    projects: projects.sort((left, right) => left.name.localeCompare(right.name, 'zh-CN')),
    unassignedTasks: unassignedTasks.sort(compareTaskLocation),
  }
}

export function filterProjects(
  projects: readonly ProjectRecord[],
  filter: ProjectFilter,
): ProjectRecord[] {
  const query = normalized(filter.query)
  const area = normalized(filter.area)
  const tags = filter.tags.map(normalizeTag).filter(Boolean)
  return projects
    .filter((project) => {
      const status = project.configured ? project.status : 'candidate'
      if (filter.status !== 'all' && status !== filter.status) return false
      if (area && !normalized(project.area ?? '').includes(area)) return false
      const projectTags = project.tags.map(normalizeTag)
      if (tags.some((tag) =>
        !projectTags.some((candidate) =>
          candidate === tag || candidate.startsWith(`${tag}/`)))) return false
      if (query && !normalized([
        project.name,
        project.folderPath ?? '',
        project.homePath ?? '',
        project.area ?? '',
        ...project.tags,
      ].join('\n')).includes(query)) return false
      return true
    })
    .sort((left, right) => compareProjects(left, right, filter.sort))
}

function findCandidateHome(
  folder: ProjectSourceFolder,
  files: readonly ProjectSourceFile[],
): ProjectSourceFile | null {
  const scoped = files.filter((file) => isInside(file.path, folder.path))
  const declared = scoped
    .filter(isProjectFile)
    .sort((left, right) =>
      pathDepth(left.path) - pathDepth(right.path) ||
      left.path.localeCompare(right.path))[0]
  if (declared) return declared
  const direct = scoped.filter((file) => dirname(file.path) === folder.path)
  const sameName = direct.find((file) =>
    basename(file.path).toLocaleLowerCase() ===
      `${folder.name}.md`.toLocaleLowerCase())
  if (sameName) return sameName
  return direct.find((file) =>
    basename(file.path).toLocaleLowerCase() === 'readme.md') ?? null
}

function createProject(
  folder: ProjectSourceFolder | null,
  home: ProjectSourceFile | null,
  entries: readonly ProjectSourceEntry[],
  statusSettings: ProjectStatusSettings,
): ProjectRecord {
  const folderPath = folder?.path ?? null
  const name = scalarText(home?.frontmatter.title) ??
    folder?.name ?? markdownStem(home?.path ?? '未命名项目')
  return {
    id: home ? `home:${home.path}` : `folder:${folder!.path}`,
    name,
    folderPath,
    homePath: home?.path ?? null,
    configured: home !== null,
    status: home ? projectStatus(home.frontmatter, statusSettings) ?? 'planning' : null,
    area: scalarText(home?.frontmatter.area),
    tags: home ? uniqueTags(home.tags) : [],
    due: normalizeDateKey(home?.frontmatter.due),
    modified: latestModified(folderPath, home?.path ?? null, entries),
    files: [],
    tasks: [],
    mentions: [],
    openTasks: 0,
    completedTasks: 0,
  }
}

function projectForTask(
  task: TaskRecord,
  projects: readonly ProjectRecord[],
  resolveLink?: (target: string, sourcePath?: string) => string | null,
): ProjectRecord | null {
  const explicit = fieldValue(task.fields, 'project')?.trim()
  if (explicit) {
    return projectForReference(explicit, projects, resolveLink)
  }
  return projects
    .filter((project) =>
      project.folderPath && isInside(task.path, project.folderPath))
    .sort((left, right) =>
      (right.folderPath?.length ?? 0) - (left.folderPath?.length ?? 0))[0] ?? null
}

function assignProjectFiles(
  projects: readonly ProjectRecord[],
  files: readonly ProjectSourceFile[],
  entries: readonly ProjectSourceEntry[],
  resolveLink?: (target: string, sourcePath?: string) => string | null,
): void {
  const entriesByPath = new Map(entries
    .filter((entry) => entry.kind === 'file')
    .map((entry) => [entry.path, entry]))
  const metadataByPath = new Map(files.map((file) => [file.path, file]))
  const assigned = new Map(projects.map((project) => [
    project.id,
    new Map<string, ProjectMemberFile>(),
  ]))

  for (const project of projects) {
    if (project.homePath) addProjectFile(
      assigned.get(project.id)!,
      project.homePath,
      'home',
      entriesByPath,
    )
  }

  for (const entry of entriesByPath.values()) {
    const metadata = metadataByPath.get(entry.path)
    const references = metadata ? projectReferences(metadata.frontmatter) : []
    if (references.length > 0) {
      for (const reference of references) {
        const project = projectForReference(reference, projects, resolveLink)
        if (project) addProjectFile(
          assigned.get(project.id)!,
          entry.path,
          project.homePath === entry.path ? 'home' : 'explicit',
          entriesByPath,
        )
      }
      continue
    }
    const project = containingProject(entry.path, projects)
    if (project) addProjectFile(
      assigned.get(project.id)!,
      entry.path,
      project.homePath === entry.path ? 'home' : 'folder',
      entriesByPath,
    )
  }

  for (const project of projects) {
    project.files = [...assigned.get(project.id)!.values()].sort(compareMemberFiles)
    project.modified = Math.max(
      project.modified,
      ...project.files.map((file) => file.modified),
    )
  }
}

function addProjectFile(
  target: Map<string, ProjectMemberFile>,
  path: string,
  source: ProjectFileSource,
  entriesByPath: ReadonlyMap<string, ProjectSourceEntry>,
): void {
  const existing = target.get(path)
  if (existing && projectFileSourceOrder(existing.source) <= projectFileSourceOrder(source))
    return
  target.set(path, {
    path,
    name: displayFileName(path),
    source,
    modified: entriesByPath.get(path)?.mtime ?? 0,
  })
}

function collectProjectMentions(
  projects: readonly ProjectRecord[],
  files: readonly ProjectSourceFile[],
  entries: readonly ProjectSourceEntry[],
  resolveLink?: (target: string, sourcePath?: string) => string | null,
): void {
  const modified = new Map(entries.map((entry) => [entry.path, entry.mtime]))
  for (const project of projects) {
    const members = new Set(project.files.map((file) => file.path))
    const mentions = new Map<string, ProjectMention>()
    const projectTarget = project.homePath ?? project.folderPath ?? project.id
    for (const task of project.tasks) {
      if (!dateFromFilePrefix(task.path) || members.has(task.path)) continue
      const id = `task\0${task.id}`
      mentions.set(id, {
        id,
        sourcePath: task.path,
        targetPath: projectTarget,
        openPath: task.path,
        kind: 'daily',
        context: { before: null, line: task.text, after: null },
        modified: modified.get(task.path) ?? 0,
      })
    }
    for (const file of files) {
      const sourceIsMember = members.has(file.path)
      for (const link of file.links) {
        const targetPath = resolveLink?.(link.target, file.path) ?? null
        if (!targetPath || members.has(file.path) === members.has(targetPath)) continue
        const targetIsMember = members.has(targetPath)
        const kind: ProjectMentionKind = sourceIsMember
          ? 'outgoing'
          : dateFromFilePrefix(file.path) ? 'daily' : 'incoming'
        if (!sourceIsMember && !targetIsMember) continue
        const id = `${file.path}\0${targetPath}\0${link.from}`
        mentions.set(id, {
          id,
          sourcePath: file.path,
          targetPath,
          openPath: sourceIsMember ? targetPath : file.path,
          kind,
          context: link.context,
          modified: modified.get(file.path) ?? 0,
        })
      }
    }
    project.mentions = [...mentions.values()].sort((left, right) =>
      right.modified - left.modified ||
      left.sourcePath.localeCompare(right.sourcePath) ||
      left.id.localeCompare(right.id))
  }
}

function projectForReference(
  value: string,
  projects: readonly ProjectRecord[],
  resolveLink?: (target: string, sourcePath?: string) => string | null,
): ProjectRecord | null {
  const target = projectReferenceTarget(value)
  const resolved = resolveLink?.(target) ?? null
  if (resolved) {
    const byHome = projects.find((project) => project.homePath === resolved)
    if (byHome) return byHome
  }
  const reference = normalizedReference(target)
  return projects.find((project) => projectAliases(project).has(reference)) ?? null
}

function containingProject(
  path: string,
  projects: readonly ProjectRecord[],
): ProjectRecord | null {
  return projects
    .filter((project) => project.folderPath && isInside(path, project.folderPath))
    .sort((left, right) =>
      (right.folderPath?.length ?? 0) - (left.folderPath?.length ?? 0))[0] ?? null
}

function projectReferences(frontmatter: Readonly<Record<string, unknown>>): string[] {
  const values = [
    ...propertyValues(frontmatterValue(frontmatter, 'project')),
    ...propertyValues(frontmatterValue(frontmatter, 'projects')),
  ]
  return values
    .filter((item): item is string => typeof item === 'string')
    .map((item) => stripQuotes(item.trim()))
    .filter(Boolean)
}

function propertyValues(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value == null ? [] : [value]
}

function projectAliases(project: ProjectRecord): Set<string> {
  const values = [project.name]
  if (project.folderPath) {
    values.push(project.folderPath, basename(project.folderPath))
  }
  if (project.homePath) {
    values.push(project.homePath, markdownStem(project.homePath))
  }
  return new Set(values.map(normalizedReference))
}

function projectReferenceTarget(value: string): string {
  const wikiLink = /\[\[([^\]]+)\]\]/.exec(value)?.[1]
  return (wikiLink ?? value).split('|', 1)[0].split('#', 1)[0].trim()
}

function isProjectFile(file: ProjectSourceFile): boolean {
  const type = file.frontmatter.type
  return typeof type === 'string'
    ? normalized(type) === 'project'
    : Array.isArray(type) && type.some((value) =>
      typeof value === 'string' && normalized(value) === 'project')
}

function projectStatus(
  frontmatter: Readonly<Record<string, unknown>>,
  settings: ProjectStatusSettings,
): ProjectStatus | null {
  const value = frontmatterValue(frontmatter, settings.key)
  if (typeof value !== 'string') return null
  const status = normalized(value)
  return PROJECT_STATUSES.find((candidate) =>
    normalized(settings.values[candidate]) === status) ?? null
}

function frontmatterValue(
  frontmatter: Readonly<Record<string, unknown>>,
  key: string,
): unknown {
  if (Object.hasOwn(frontmatter, key)) return frontmatter[key]
  const normalizedKey = normalized(key)
  const entry = Object.entries(frontmatter).find(([candidate]) =>
    normalized(candidate) === normalizedKey)
  return entry?.[1]
}

function scalarText(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return null
}

function uniqueTags(tags: readonly string[]): string[] {
  return [...new Set(tags.map((tag) => tag.replace(/^#/, '').trim()).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, 'zh-CN'))
}

function latestModified(
  folderPath: string | null,
  homePath: string | null,
  entries: readonly ProjectSourceEntry[],
): number {
  let latest = 0
  for (const entry of entries) {
    if (
      entry.path === homePath ||
      (folderPath !== null && isInside(entry.path, folderPath))
    ) latest = Math.max(latest, entry.mtime)
  }
  return latest
}

function compareProjects(
  left: ProjectRecord,
  right: ProjectRecord,
  sort: ProjectSort,
): number {
  if (sort === 'name') return compareProjectName(left, right)
  if (sort === 'modified')
    return right.modified - left.modified || compareProjectName(left, right)
  if (sort === 'progress') {
    const leftProgress = projectProgress(left)
    const rightProgress = projectProgress(right)
    return rightProgress - leftProgress || compareProjectName(left, right)
  }
  const leftDue = left.due ? Date.parse(`${left.due}T00:00:00Z`) : null
  const rightDue = right.due ? Date.parse(`${right.due}T00:00:00Z`) : null
  if (leftDue !== null && rightDue !== null && leftDue !== rightDue)
    return (leftDue - rightDue) * (sort === 'due-desc' ? -1 : 1)
  if (leftDue !== null && rightDue === null) return -1
  if (leftDue === null && rightDue !== null) return 1
  return compareProjectName(left, right)
}

function projectProgress(project: ProjectRecord): number {
  return project.tasks.length === 0
    ? -1
    : project.completedTasks / project.tasks.length
}

function compareProjectName(left: ProjectRecord, right: ProjectRecord): number {
  return left.name.localeCompare(right.name, 'zh-CN') || left.id.localeCompare(right.id)
}

function compareTaskLocation(left: TaskRecord, right: TaskRecord): number {
  return left.path.localeCompare(right.path) || left.line - right.line
}

function compareMemberFiles(
  left: ProjectMemberFile,
  right: ProjectMemberFile,
): number {
  return projectFileSourceOrder(left.source) - projectFileSourceOrder(right.source) ||
    left.path.localeCompare(right.path, 'zh-CN')
}

function projectFileSourceOrder(source: ProjectFileSource): number {
  return source === 'home' ? 0 : source === 'folder' ? 1 : 2
}

function displayFileName(path: string): string {
  return basename(path).replace(/\.md$/i, '')
}

function stripQuotes(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) return value.slice(1, -1).trim()
  return value
}

function markdownStem(path: string): string {
  return basename(path).replace(/\.md$/i, '')
}

function isInside(path: string, folder: string): boolean {
  return path.startsWith(`${folder}/`)
}

function pathDepth(path: string): number {
  return path.split('/').length
}

function normalizePath(value: string): string {
  return value.trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
}

function normalizedReference(value: string): string {
  return normalizePath(value).replace(/\.md$/i, '').toLocaleLowerCase()
}

function normalized(value: string): string {
  return value.trim().toLocaleLowerCase()
}

function normalizeTag(value: string): string {
  return normalized(value).replace(/^#/, '')
}
