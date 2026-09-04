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
