import type { VaultEntry } from '../vault/adapters/VaultAdapter.ts'
import type { DragManager } from './DragManager.ts'

export const CNOTE_FILE_DRAG_TYPE = 'application/x-cnote-vault-entry'

export function setDraggedVaultEntry(
  manager: DragManager,
  transfer: DataTransfer,
  entry: VaultEntry,
): void {
  manager.setPayload(transfer, { kind: 'vault-entry', entry })
  transfer.setData(CNOTE_FILE_DRAG_TYPE, JSON.stringify(entry))
  transfer.setData('text/plain', entry.path)
}

export function hasDraggedVaultEntry(
  manager: DragManager,
  transfer: DataTransfer | null,
): boolean {
  return manager.getPayload(transfer)?.kind === 'vault-entry' ||
    (transfer?.types.includes(CNOTE_FILE_DRAG_TYPE) ?? false)
}

export function getDraggedVaultEntry(
  manager: DragManager,
  transfer: DataTransfer | null,
): VaultEntry | null {
  if (!transfer) return null
  const payload = manager.getPayload(transfer)
  if (payload?.kind === 'vault-entry') return payload.entry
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
