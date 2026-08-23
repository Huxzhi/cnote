import { basename } from '../vault/adapters/VaultAdapter.ts'

interface LinkLookup {
  kind: string
  path?: string
}

export function wikiLinkForPath(
  path: string,
  resolveLink?: (target: string) => LinkLookup,
): string {
  const fullTarget = path.replace(/\.md$/i, '')
  const shortTarget = basename(path).replace(/\.md$/i, '')
  const resolution = resolveLink?.(shortTarget)
  const target = resolution?.kind === 'resolved' && resolution.path === path
    ? shortTarget
    : fullTarget
  return `[[${target}]]`
}
