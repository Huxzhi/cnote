import { isVaultInternalPath } from '../vault.ts'

export const DEFAULT_INDEX_EXCLUDE_PATTERNS = [
  'node_modules',
  '.npm',
  'npm-cache',
  '.DS_Store',
  '._*',
  '.*',
] as const

export function parseIndexExcludePatterns(value: string): string[] {
  return normalizeIndexExcludePatterns(value.split(/[\n,，]/))
}

export function normalizeIndexExcludePatterns(
  patterns: readonly string[],
): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  for (const value of patterns) {
    const pattern = value.trim()
    const key = pattern.toLocaleLowerCase()
    if (
      !pattern ||
      pattern === '.' ||
      pattern === '..' ||
      pattern.includes('/') ||
      pattern.includes('\\') ||
      seen.has(key)
    ) continue
    seen.add(key)
    result.push(pattern)
  }
  return result
}

export function isIndexablePath(
  path: string,
  patterns: readonly string[],
): boolean {
  return createIndexPathFilter(patterns)(path)
}

export function createIndexPathFilter(
  patterns: readonly string[],
): (path: string) => boolean {
  const matchers = normalizeIndexExcludePatterns(patterns).map(
    createNameMatcher,
  )
  return (path) => {
    if (!isIndexPathStructurallyValid(path)) return false
    if (path === '') return true
    const segments = path.split('/')
    return !segments.some((segment) =>
      matchers.some((matches) => matches(segment)),
    )
  }
}

export function isIndexPathStructurallyValid(path: string): boolean {
  if (path === '') return true
  if (isVaultInternalPath(path)) return false
  return path.split('/').every(
    (segment) => segment !== '' && segment !== '..',
  )
}

function createNameMatcher(pattern: string): (name: string) => boolean {
  const source = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replaceAll('*', '.*')
    .replaceAll('?', '.')
  const expression = new RegExp(`^${source}$`, 'i')
  return (name) => expression.test(name)
}
