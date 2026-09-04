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
  'procfile', 'rakefile',
])

export function isProjectCodeFile(path: string): boolean {
  const name = path.split('/').at(-1)?.toLocaleLowerCase() ?? ''
  if (CODE_FILE_NAMES.has(name)) return true
  const extension = name.includes('.') ? name.split('.').at(-1) ?? '' : ''
  return CODE_EXTENSIONS.has(extension)
}

export function isPathInsideFolder(path: string, folderPath: string): boolean {
  const folder = folderPath.replace(/^\/+|\/+$/g, '')
  return Boolean(folder) && path.startsWith(`${folder}/`)
}

export interface ProjectCodeFolder<T extends { path: string }> {
  path: string
  files: T[]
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
    if (relativeParts.at(-1)?.toLocaleLowerCase() === 'package.json')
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
  return roots.map((path) => ({
    path,
    files: scoped.filter((file) => isPathInsideFolder(file.path, path)),
  })).filter((entry) => entry.files.length > 0)
}

function joinParts(root: string, parts: readonly string[]): string {
  return parts.length ? `${root}/${parts.join('/')}` : root
}

function pathDepth(path: string): number {
  return path.split('/').filter(Boolean).length
}
