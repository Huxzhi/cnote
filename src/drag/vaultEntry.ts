import type { VaultEntry } from '../vault/adapters/VaultAdapter.ts'
import type { DragManager } from './DragManager.ts'
import type { VaultEntryDragData } from './types.ts'

export const CNOTE_FILE_DRAG_TYPE = 'application/x-cnote-vault-entry'

export function setDraggedVaultEntry(
  manager: DragManager,
  transfer: DataTransfer,
  entry: VaultEntry,
): void {
  // VaultNode carries parent/children references and is therefore circular.
  // Drag data crosses a serialization boundary, so only keep its stable identity.
  const data: VaultEntryDragData = {
    name: entry.name,
    path: entry.path,
    kind: entry.kind,
  }
  manager.setPayload(transfer, { kind: 'vault-entry', entry: data })
  transfer.setData(CNOTE_FILE_DRAG_TYPE, JSON.stringify(data))
  transfer.setData('text/plain', data.path)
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
