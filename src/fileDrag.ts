import { basename, type VaultEntry } from './vault/vault.ts'

export const CNOTE_FILE_DRAG_TYPE = 'application/x-cnote-vault-entry'

export function setDraggedVaultEntry(
  transfer: DataTransfer,
  entry: VaultEntry,
): void {
  transfer.effectAllowed = 'copyMove'
  transfer.setData(CNOTE_FILE_DRAG_TYPE, JSON.stringify(entry))
  transfer.setData('text/plain', entry.path)
}

export function hasDraggedVaultEntry(transfer: DataTransfer | null): boolean {
  return transfer?.types.includes(CNOTE_FILE_DRAG_TYPE) ?? false
}

export function getDraggedVaultEntry(
  transfer: DataTransfer | null,
): VaultEntry | null {
  if (!transfer) return null
  try {
    const value: unknown = JSON.parse(transfer.getData(CNOTE_FILE_DRAG_TYPE))
    if (!value || typeof value !== 'object') return null
    const { name, path, kind } = value as Partial<VaultEntry>
    if (
      typeof name !== 'string' ||
      typeof path !== 'string' ||
      (kind !== 'file' && kind !== 'folder')
    ) return null
    return { name, path, kind }
  } catch {
    return null
  }
}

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
