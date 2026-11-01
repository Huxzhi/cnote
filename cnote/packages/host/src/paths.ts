/**
 * Vault-relative path helpers. The public surface uses POSIX separators,
 * no leading slash, and rejects empty segments and traversal.
 * @module dsh-vault-index/paths
 */

export function fileNameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

export function dirNameOf(path: string): string {
  const index = path.lastIndexOf('/')
  return index < 0 ? '' : path.slice(0, index)
}

export function stemOf(path: string): string {
  const name = fileNameOf(path)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}

export function extensionOf(path: string): string {
  const name = fileNameOf(path)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/**
 * Normalize a caller-supplied Vault-relative path. Returns `null` when the
 * path is absolute, contains `..`, `.`, empty segments or NUL. An empty string
 * is accepted and means the Vault root (folder queries only).
 */
export function normalizeVaultPath(input: string): string | null {
  if (input.includes('\0')) return null
  let value = input.trim().replaceAll('\\', '/')
  if (value === '') return ''
  if (value.startsWith('/')) return null
  if (/^[a-zA-Z]:\//.test(value)) return null
  const segments: string[] = []
  for (const segment of value.split('/')) {
    if (segment === '' || segment === '.') return null
    if (segment === '..') return null
    segments.push(segment)
  }
  return segments.join('/')
}

/** True when `path` is `folder` itself or a descendant of it. */
export function isUnder(path: string, folder: string): boolean {
  if (folder === '') return true
  return path === folder || path.startsWith(`${folder}/`)
}

/** Join a folder and a direct child name, keeping POSIX separators. */
export function joinVaultPath(folder: string, name: string): string {
  return folder === '' ? name : `${folder}/${name}`
}

/** Resolve `..` inside a Vault-relative base without escaping the root. */
export function joinVaultRelative(
  baseFolder: string,
  relative: string,
): string | null {
  const segments = baseFolder === '' ? [] : baseFolder.split('/')
  for (const segment of relative.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (segments.length === 0) return null
      segments.pop()
    } else {
      segments.push(segment)
    }
  }
  return segments.join('/')
}
