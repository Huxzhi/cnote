import type { VaultObservedChange } from './VaultAdapter.ts'

interface FileSystemChangeRecordLike {
  type:
    | 'appeared'
    | 'disappeared'
    | 'modified'
    | 'moved'
    | 'unknown'
    | 'errored'
  changedHandle: FileSystemHandle | null
  relativePathComponents: readonly string[]
  relativePathMovedFrom?: readonly string[]
}

interface FileSystemObserverLike {
  observe(
    handle: FileSystemHandle,
    options?: { recursive?: boolean },
  ): Promise<void>
  disconnect(): void
}

interface FileSystemObserverConstructor {
  new (
    callback: (records: readonly FileSystemChangeRecordLike[]) => void,
  ): FileSystemObserverLike
}

function observerConstructor(): FileSystemObserverConstructor | null {
  const value = (
    globalThis as typeof globalThis & {
      FileSystemObserver?: FileSystemObserverConstructor
    }
  ).FileSystemObserver
  return typeof value === 'function' ? value : null
}

export function canObserveFileSystem(): boolean {
  return observerConstructor() !== null
}

/** Uses the experimental browser observer when available; callers retain polling as fallback. */
export function observeFileSystem(
  root: FileSystemDirectoryHandle,
  onChanges: (changes: readonly VaultObservedChange[]) => void,
): (() => void) | null {
  const Observer = observerConstructor()
  if (!Observer) return null
  let active = true
  const observer = new Observer((records) => {
    if (!active) return
    const changes = records.flatMap(toVaultChanges)
    if (changes.length > 0) onChanges(changes)
  })
  void observer.observe(root, { recursive: true }).catch(() => {
    if (active) onChanges([{ type: 'rescan' }])
  })
  return () => {
    active = false
    observer.disconnect()
  }
}

function toVaultChanges(
  record: FileSystemChangeRecordLike,
): VaultObservedChange[] {
  const path = record.relativePathComponents.join('/')
  switch (record.type) {
    case 'appeared':
      return path ? [{ type: 'create', path }] : [{ type: 'rescan' }]
    case 'disappeared':
      return path ? [{ type: 'delete', path }] : [{ type: 'rescan' }]
    case 'modified':
      if (!path || record.changedHandle?.kind !== 'file') return []
      return [{ type: 'modify', path }]
    case 'moved': {
      const oldPath = record.relativePathMovedFrom?.join('/') ?? ''
      return oldPath && path
        ? [{ type: 'rename', oldPath, newPath: path }]
        : [{ type: 'rescan' }]
    }
    case 'unknown':
    case 'errored':
      return [{ type: 'rescan' }]
  }
}
