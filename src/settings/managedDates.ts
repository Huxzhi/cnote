/** Vault-relative folder paths, independent of template and scan settings. */
export function normalizeDateIgnoredFolders(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((entry): entry is string => typeof entry === 'string')
    .map(entry => entry.trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, ''))
    .filter(entry => entry.length > 0 && !entry.split('/').some(part =>
      !part || part === '.' || part === '..' || /[*?:]/.test(part))))]
}

export function isDateIgnored(path: string, folders: readonly string[]): boolean {
  const normalized = path.replaceAll('\\', '/').replace(/^\/+/, '')
  return folders.some(folder => normalized.startsWith(`${folder}/`))
}
