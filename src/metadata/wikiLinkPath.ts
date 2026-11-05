export type WikiLinkPathFormat = 'relative' | 'absolute' | 'short'

export function resolveRelativeWikiTarget(target: string, sourcePath?: string): string | null {
  if (!/^\.\.?\//.test(target)) return target.replace(/^\//, '')
  if (!sourcePath) return null
  const parts = sourcePath.split('/').slice(0, -1)
  for (const part of target.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') { if (!parts.length) return null; parts.pop() }
    else parts.push(part)
  }
  return parts.join('/')
}

/** Build once from the post-rename file tree, including files not downloaded yet. */
export function createWikiLinkFormatter(paths: readonly string[]) {
  const names = new Map<string, Set<string>>()
  for (const path of paths) {
    const name = path.split('/').pop()!
    const dot = name.lastIndexOf('.')
    for (const key of [name, dot > 0 ? name.slice(0, dot) : name]) {
      const normalized = key.toLowerCase()
      const matches = names.get(normalized) ?? new Set<string>()
      matches.add(path)
      names.set(normalized, matches)
    }
  }
  return (targetPath: string, sourcePath: string, format: WikiLinkPathFormat, keepMarkdownExtension = false) => {
    // Keep the extension for dotted basenames so a full path remains unambiguous.
    const target = !keepMarkdownExtension && !targetPath.split('/').pop()!.replace(/\.md$/i, '').includes('.')
      ? targetPath.replace(/\.md$/i, '') : targetPath
    const name = target.split('/').pop()!
    if (format === 'short' && names.get(name.toLowerCase())?.size === 1) return name
    if (format !== 'relative') return target
    const sourceParts = sourcePath.split('/').slice(0, -1), targetParts = target.split('/')
    while (sourceParts.length && targetParts.length > 1 && sourceParts[0] === targetParts[0]) {
      sourceParts.shift(); targetParts.shift()
    }
    const relative = '../'.repeat(sourceParts.length) + targetParts.join('/')
    return relative.startsWith('../') ? relative : `./${relative}`
  }
}
