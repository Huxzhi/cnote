const CODE_EXTENSIONS = new Set([
  'bat', 'bash', 'c', 'cc', 'cjs', 'clj', 'cmd', 'coffee', 'cpp', 'cs', 'css',
  'cxx', 'dart', 'diff', 'dockerfile', 'elm', 'fish', 'fs', 'fsx', 'go', 'gradle',
  'graphql', 'gql', 'h', 'handlebars', 'hbs', 'hpp', 'htm', 'html', 'ini', 'java',
  'js', 'json', 'json5', 'jsonc', 'jsx', 'kt', 'kts', 'less', 'lock', 'lua', 'm',
  'makefile', 'mdx', 'mjs', 'mm', 'nim', 'npmrc', 'php', 'pl', 'properties', 'ps1',
  'py', 'pyw', 'r', 'rb', 'rs', 'sass', 'scala', 'scss', 'sh', 'sql', 'svelte',
  'swift', 'toml', 'ts', 'tsx', 'vue', 'xml', 'yaml', 'yml', 'zig', 'zsh',
])

const CODE_FILE_NAMES = new Set([
  '.babelrc', '.editorconfig', '.eslintignore', '.eslintrc', '.gitattributes',
  '.gitignore', '.npmignore', '.npmrc', '.prettierignore', '.prettierrc',
  'cmakelists.txt', 'containerfile', 'dockerfile', 'gemfile', 'makefile',
  'pipfile', 'procfile', 'rakefile', 'requirements.txt',
])

const LANGUAGE_MARKERS = new Map<string, string>([
  ['package.json', 'JavaScript/TypeScript'],
  ['requirements.txt', 'Python'],
  ['pyproject.toml', 'Python'],
  ['pipfile', 'Python'],
  ['setup.py', 'Python'],
  ['tox.ini', 'Python'],
  ['cmakelists.txt', 'C/C++'],
  ['makefile', 'C/C++'],
  ['meson.build', 'C/C++'],
  ['pom.xml', 'Java'],
  ['build.gradle', 'Java/Kotlin'],
  ['build.gradle.kts', 'Java/Kotlin'],
  ['settings.gradle', 'Java/Kotlin'],
  ['settings.gradle.kts', 'Java/Kotlin'],
  ['gradlew', 'Java/Kotlin'],
  ['cargo.toml', 'Rust'],
  ['go.mod', 'Go'],
  ['composer.json', 'PHP'],
  ['gemfile', 'Ruby'],
])

const EXTENSION_LANGUAGES = new Map<string, string>([
  ['py', 'Python'],
  ['pyw', 'Python'],
  ['c', 'C/C++'],
  ['h', 'C/C++'],
  ['cc', 'C/C++'],
  ['cpp', 'C/C++'],
  ['cxx', 'C/C++'],
  ['hpp', 'C/C++'],
  ['java', 'Java'],
  ['kt', 'Kotlin'],
  ['kts', 'Kotlin'],
  ['js', 'JavaScript/TypeScript'],
  ['jsx', 'JavaScript/TypeScript'],
  ['mjs', 'JavaScript/TypeScript'],
  ['cjs', 'JavaScript/TypeScript'],
  ['ts', 'JavaScript/TypeScript'],
  ['tsx', 'JavaScript/TypeScript'],
  ['go', 'Go'],
  ['rs', 'Rust'],
  ['cs', '.NET'],
  ['fs', '.NET'],
  ['fsx', '.NET'],
  ['php', 'PHP'],
  ['rb', 'Ruby'],
])

export function isProjectCodeFile(path: string): boolean {
  const name = path.split('/').at(-1)?.toLocaleLowerCase() ?? ''
  if (CODE_FILE_NAMES.has(name)) return true
  const extension = name.includes('.') ? name.split('.').at(-1) ?? '' : ''
  return CODE_EXTENSIONS.has(extension)
}

export function isProjectMarkdownFile(path: string): boolean {
  return path.toLocaleLowerCase().endsWith('.md')
}

export function isPathInsideFolder(path: string, folderPath: string): boolean {
  const folder = folderPath.replace(/^\/+|\/+$/g, '')
  return Boolean(folder) && path.startsWith(`${folder}/`)
}

export interface ProjectCodeFolder<T extends { path: string }> {
  path: string
  files: T[]
  languages: string[]
}

/**
 * Treat the parent of a `src` directory or `package.json` as a code root.
 * When roots are nested, the shallow root owns the complete subtree once.
 */
export function findProjectCodeFolders<T extends { path: string }>(
  files: readonly T[],
  projectFolder: string,
): ProjectCodeFolder<T>[] {
  const folder = projectFolder.replace(/^\/+|\/+$/g, '')
  if (!folder) return []
  const scoped = files.filter((file) => isPathInsideFolder(file.path, folder))
  const candidates = new Set<string>()
  for (const file of scoped) {
    const relativeParts = file.path.slice(folder.length + 1).split('/')
    const fileName = relativeParts.at(-1)?.toLocaleLowerCase() ?? ''
    if (isCodeRootMarker(fileName))
      candidates.add(joinParts(folder, relativeParts.slice(0, -1)))
    for (let index = 0; index < relativeParts.length - 1; index += 1) {
      if (relativeParts[index].toLocaleLowerCase() !== 'src') continue
      candidates.add(joinParts(folder, relativeParts.slice(0, index)))
    }
  }
  const roots = [...candidates]
    .sort((left, right) => pathDepth(left) - pathDepth(right) || left.localeCompare(right))
    .filter((candidate, index, sorted) =>
      !sorted.slice(0, index).some((root) =>
        candidate === root || isPathInsideFolder(candidate, root)))
  return roots.map((path) => {
    const rootFiles = scoped.filter((file) => isPathInsideFolder(file.path, path))
    return {
      path,
      files: rootFiles,
      languages: detectCodeLanguages(rootFiles, path),
    }
  }).filter((entry) => entry.files.length > 0)
}

function isCodeRootMarker(fileName: string): boolean {
  return LANGUAGE_MARKERS.has(fileName) ||
    /\.(?:csproj|fsproj|sln)$/i.test(fileName)
}

function detectCodeLanguages<T extends { path: string }>(
  files: readonly T[],
  root: string,
): string[] {
  const languages = new Set<string>()
  for (const file of files) {
    const name = file.path.split('/').at(-1)?.toLocaleLowerCase() ?? ''
    if (dirnamePath(file.path) === root) {
      const markerLanguage = LANGUAGE_MARKERS.get(name)
      if (markerLanguage) languages.add(markerLanguage)
      if (/\.(?:csproj|fsproj|sln)$/i.test(name)) languages.add('.NET')
    }
    const extension = name.includes('.') ? name.split('.').at(-1) ?? '' : ''
    const extensionLanguage = EXTENSION_LANGUAGES.get(extension)
    if (extensionLanguage) languages.add(extensionLanguage)
  }
  if (languages.has('Java/Kotlin')) {
    languages.delete('Java')
    languages.delete('Kotlin')
  }
  return [...languages].sort((left, right) => left.localeCompare(right, 'en'))
}

function joinParts(root: string, parts: readonly string[]): string {
  return parts.length ? `${root}/${parts.join('/')}` : root
}

function pathDepth(path: string): number {
  return path.split('/').filter(Boolean).length
}

function dirnamePath(path: string): string {
  const separator = path.lastIndexOf('/')
  return separator < 0 ? '' : path.slice(0, separator)
}
