const STORAGE_PREFIX = 'cnote:projects:external-vault-root:'

export interface ProjectExternalStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export function readExternalVaultRoot(
  vaultKey: string,
  storage = browserStorage(),
): string {
  if (!storage) return ''
  try {
    const value = storage.getItem(storageKey(vaultKey))?.trim() ?? ''
    return isAbsoluteSystemPath(value) ? trimTrailingSeparators(value) : ''
  } catch {
    return ''
  }
}

export function writeExternalVaultRoot(
  vaultKey: string,
  value: string,
  storage = browserStorage(),
): boolean {
  if (!storage) return false
  const root = value.trim()
  if (root && !isAbsoluteSystemPath(root)) return false
  try {
    if (root) storage.setItem(storageKey(vaultKey), trimTrailingSeparators(root))
    else storage.removeItem(storageKey(vaultKey))
    return true
  } catch {
    return false
  }
}

export function joinExternalVaultPath(
  root: string,
  vaultRelativePath: string,
): string | null {
  const normalizedRoot = root.trim()
  if (!isAbsoluteSystemPath(normalizedRoot)) return null
  const parts = vaultRelativePath
    .replaceAll('\\', '/')
    .split('/')
    .filter(Boolean)
  if (parts.some((part) => part === '.' || part === '..')) return null
  if (parts.length === 0) return trimTrailingSeparators(normalizedRoot)
  const separator = isWindowsPath(normalizedRoot) ? '\\' : '/'
  const rootPath = trimTrailingSeparators(normalizedRoot)
  const joiner = rootPath.endsWith(separator) ? '' : separator
  return `${rootPath}${joiner}${parts.join(separator)}`
}

export function vscodeFileUrl(absolutePath: string): string | null {
  if (!isAbsoluteSystemPath(absolutePath)) return null
  const normalized = absolutePath.replaceAll('\\', '/')
  const encoded = encodeURI(normalized).replaceAll('#', '%23').replaceAll('?', '%3F')
  return `vscode://file/${encoded}`
}

export function openVsCodePath(absolutePath: string): boolean {
  const url = vscodeFileUrl(absolutePath)
  if (!url || typeof document === 'undefined') return false
  const link = document.createElement('a')
  link.href = url
  link.rel = 'noopener'
  link.click()
  return true
}

function browserStorage(): ProjectExternalStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function storageKey(vaultKey: string): string {
  return `${STORAGE_PREFIX}${vaultKey}`
}

function isAbsoluteSystemPath(path: string): boolean {
  return /^[a-z]:[\\/]/i.test(path) || /^\\\\[^\\]+\\[^\\]+/.test(path) || path.startsWith('/')
}

function isWindowsPath(path: string): boolean {
  return /^[a-z]:[\\/]/i.test(path) || path.startsWith('\\\\')
}

function trimTrailingSeparators(path: string): string {
  if (/^[a-z]:[\\/]$/i.test(path) || path === '/') return path
  return path.replace(/[\\/]+$/g, '')
}
