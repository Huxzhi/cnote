import { basename, dirname, joinPath } from '../../vault/adapters/VaultAdapter.ts'

export const DEFAULT_RESOURCE_FOLDER_NAMES = ['library', '资源库', '归档']

export interface FolderOverviewEntry {
  name: string
  path: string
  kind: 'file' | 'folder'
}

export interface ResourceFolderSummary {
  path: string
  fileCount: number
  folderCount: number
}

export interface CodeLanguageSummary {
  name: string
  count: number
}

export interface CodeProjectAnalysis {
  isCodeProject: boolean
  codeFileCount: number
  projectMarkers: string[]
  languages: CodeLanguageSummary[]
}

export interface FolderOverviewAnalysis {
  folderPath: string
  displayName: string
  introPath: string | null
  totalFiles: number
  totalFolders: number
  importantFiles: FolderOverviewEntry[]
  importantFolders: FolderOverviewEntry[]
  resourceFiles: FolderOverviewEntry[]
  resourceFolders: ResourceFolderSummary[]
  codeProject: CodeProjectAnalysis
}

const PROJECT_MARKER_NAMES = new Set([
  'package.json',
  'tsconfig.json',
  'jsconfig.json',
  'deno.json',
  'deno.jsonc',
  'cargo.toml',
  'go.mod',
  'pyproject.toml',
  'requirements.txt',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'composer.json',
  'gemfile',
  'makefile',
  'cmakelists.txt',
])

const CODE_LANGUAGE_BY_EXTENSION: Readonly<Record<string, string>> = {
  ts: 'TypeScript',
  tsx: 'TypeScript',
  js: 'JavaScript',
  jsx: 'JavaScript',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  py: 'Python',
  rs: 'Rust',
  go: 'Go',
  java: 'Java',
  kt: 'Kotlin',
  kts: 'Kotlin',
  c: 'C',
  h: 'C/C++',
  cc: 'C/C++',
  cpp: 'C/C++',
  cxx: 'C/C++',
  hpp: 'C/C++',
  cs: 'C#',
  rb: 'Ruby',
  php: 'PHP',
  swift: 'Swift',
  scala: 'Scala',
  vue: 'Vue',
  svelte: 'Svelte',
  html: 'HTML',
  css: 'CSS',
  scss: 'SCSS',
  less: 'Less',
  sh: 'Shell',
  bash: 'Shell',
  ps1: 'PowerShell',
  lua: 'Lua',
  dart: 'Dart',
  r: 'R',
  sql: 'SQL',
}

export function parseResourceFolderNames(value: string): string[] {
  return normalizeResourceFolderNames(value.split(/[\n,，]/))
}

export function normalizeResourceFolderNames(
  names: readonly string[],
): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  for (const value of names) {
    const name = value.trim()
    const key = name.toLocaleLowerCase()
    if (
      !name ||
      name === '.' ||
      name === '..' ||
      name.includes('/') ||
      name.includes('\\') ||
      seen.has(key)
    ) continue
    seen.add(key)
    result.push(name)
  }
  return result
}

export function analyzeFolder(
  folderPath: string,
  entries: readonly FolderOverviewEntry[],
  resourceFolderNames: readonly string[],
): FolderOverviewAnalysis {
  const root = normalizeFolderPath(folderPath)
  const resourceNames = new Set(
    normalizeResourceFolderNames(resourceFolderNames).map((name) =>
      name.toLocaleLowerCase()),
  )
  const descendants = entries.filter((entry) =>
    isDescendant(root, entry.path),
  )
  const files = descendants.filter((entry) => entry.kind === 'file')
  const folders = descendants.filter((entry) => entry.kind === 'folder')
  const importantFiles: FolderOverviewEntry[] = []
  const importantFolders: FolderOverviewEntry[] = []
  const resourceFiles: FolderOverviewEntry[] = []
  const resourceRoots = new Map<string, ResourceFolderSummary>()

  for (const folder of folders) {
    const resourceRoot = findResourceRoot(root, folder, resourceNames)
    if (!resourceRoot) importantFolders.push(folder)
    else ensureResourceSummary(resourceRoots, resourceRoot).folderCount += 1
  }
  for (const file of files) {
    const resourceRoot = findResourceRoot(root, file, resourceNames)
    if (!resourceRoot) importantFiles.push(file)
    else {
      resourceFiles.push(file)
      ensureResourceSummary(resourceRoots, resourceRoot).fileCount += 1
    }
  }

  const byPath = (left: FolderOverviewEntry, right: FolderOverviewEntry) =>
    left.path.localeCompare(right.path, undefined, { sensitivity: 'base' })
  importantFiles.sort(byPath)
  importantFolders.sort(byPath)
  resourceFiles.sort(byPath)

  return {
    folderPath: root,
    displayName: root ? basename(root) : 'Vault 根目录',
    introPath: findIntroPath(root, files),
    totalFiles: files.length,
    totalFolders: folders.length,
    importantFiles,
    importantFolders,
    resourceFiles,
    resourceFolders: [...resourceRoots.values()].sort((left, right) =>
      left.path.localeCompare(right.path, undefined, { sensitivity: 'base' }),
    ),
    codeProject: analyzeCodeProject(importantFiles),
  }
}

function analyzeCodeProject(
  files: readonly FolderOverviewEntry[],
): CodeProjectAnalysis {
  const projectMarkers = files
    .filter((file) => isProjectMarker(file.name))
    .map((file) => file.path)
  const languageCounts = new Map<string, number>()
  let codeFileCount = 0
  for (const file of files) {
    const extension = file.name.includes('.')
      ? file.name.slice(file.name.lastIndexOf('.') + 1).toLocaleLowerCase()
      : ''
    const language = CODE_LANGUAGE_BY_EXTENSION[extension]
    if (!language) continue
    codeFileCount += 1
    languageCounts.set(language, (languageCounts.get(language) ?? 0) + 1)
  }
  const codeRatio = codeFileCount / Math.max(1, files.length)
  return {
    isCodeProject:
      projectMarkers.length > 0 ||
      codeFileCount >= 3 ||
      (codeFileCount > 0 && codeRatio >= 0.5),
    codeFileCount,
    projectMarkers,
    languages: [...languageCounts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((left, right) =>
        right.count - left.count || left.name.localeCompare(right.name),
      ),
  }
}

function isProjectMarker(name: string): boolean {
  const normalized = name.toLocaleLowerCase()
  return PROJECT_MARKER_NAMES.has(normalized) ||
    /^(vite|webpack|rollup|eslint|prettier)\.config\.[cm]?[jt]s$/.test(
      normalized,
    ) ||
    /\.(sln|csproj|fsproj|vbproj)$/.test(normalized)
}

function findIntroPath(
  root: string,
  files: readonly FolderOverviewEntry[],
): string | null {
  const directFiles = files.filter((file) => dirname(file.path) === root)
  const folderName = root ? basename(root).toLocaleLowerCase() : ''
  if (folderName) {
    const sameName = directFiles.find(
      (file) => file.name.toLocaleLowerCase() === `${folderName}.md`,
    )
    if (sameName) return sameName.path
  }
  return directFiles.find(
    (file) => file.name.toLocaleLowerCase() === 'readme.md',
  )?.path ?? null
}

function findResourceRoot(
  root: string,
  entry: FolderOverviewEntry,
  resourceNames: ReadonlySet<string>,
): string | null {
  if (resourceNames.size === 0) return null
  const relative = relativePath(root, entry.path)
  const parts = relative.split('/')
  const directoryParts = entry.kind === 'file' ? parts.slice(0, -1) : parts
  const index = directoryParts.findIndex((part) =>
    resourceNames.has(part.toLocaleLowerCase()),
  )
  if (index < 0) return null
  return directoryParts
    .slice(0, index + 1)
    .reduce((path, part) => joinPath(path, part), root)
}

function ensureResourceSummary(
  summaries: Map<string, ResourceFolderSummary>,
  path: string,
): ResourceFolderSummary {
  let summary = summaries.get(path)
  if (!summary) {
    summary = { path, fileCount: 0, folderCount: 0 }
    summaries.set(path, summary)
  }
  return summary
}

function isDescendant(root: string, path: string): boolean {
  return root === '' ? path !== '' : path.startsWith(`${root}/`)
}

function relativePath(root: string, path: string): string {
  return root === '' ? path : path.slice(root.length + 1)
}

function normalizeFolderPath(path: string): string {
  return path.trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
}
