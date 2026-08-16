export interface SyncFileEntry {
  path: string
  name: string
  kind: 'file' | 'folder'
  mtime: number
  size: number
  sourceRevision?: string
  contentHash?: string
}

export type FileSyncOperation =
  | { type: 'upload'; path: string }
  | { type: 'download'; path: string }
  | { type: 'delete-local'; path: string }
  | { type: 'delete-remote'; path: string }
  | {
      type: 'conflict'
      path: string
      localHash?: string
      remoteHash?: string
      baseHash?: string
    }

/**
 * Three-way, path-based reconciliation. Deletes are propagated only when the
 * path existed in the previous successful base; first-contact differences are
 * conflicts and are never overwritten silently.
 */
export function planFileSync(
  localEntries: readonly SyncFileEntry[],
  remoteEntries: readonly SyncFileEntry[],
  baseHashes: ReadonlyMap<string, string>,
): FileSyncOperation[] {
  const local = fileHashMap(localEntries)
  const remote = fileHashMap(remoteEntries)
  const paths = [...new Set([
    ...local.keys(),
    ...remote.keys(),
    ...baseHashes.keys(),
  ])].sort()
  const operations: FileSyncOperation[] = []

  for (const path of paths) {
    const localHash = local.get(path)
    const remoteHash = remote.get(path)
    const baseHash = baseHashes.get(path)
    if (localHash === remoteHash) continue

    if (baseHash === undefined) {
      if (localHash === undefined && remoteHash !== undefined) {
        operations.push({ type: 'download', path })
      } else if (localHash !== undefined && remoteHash === undefined) {
        operations.push({ type: 'upload', path })
      } else if (localHash !== undefined && remoteHash !== undefined) {
        operations.push({
          type: 'conflict',
          path,
          localHash,
          remoteHash,
        })
      }
      continue
    }

    const localChanged = localHash !== baseHash
    const remoteChanged = remoteHash !== baseHash
    if (localChanged && remoteChanged) {
      operations.push({
        type: 'conflict',
        path,
        ...(localHash ? { localHash } : {}),
        ...(remoteHash ? { remoteHash } : {}),
        baseHash,
      })
    } else if (localChanged) {
      operations.push(
        localHash === undefined
          ? { type: 'delete-remote', path }
          : { type: 'upload', path },
      )
    } else if (remoteChanged) {
      operations.push(
        remoteHash === undefined
          ? { type: 'delete-local', path }
          : { type: 'download', path },
      )
    }
  }
  return operations
}

export function fileHashMap(
  entries: readonly SyncFileEntry[],
): Map<string, string> {
  const hashes = new Map<string, string>()
  for (const entry of entries) {
    if (entry.kind === 'file' && entry.contentHash)
      hashes.set(entry.path, entry.contentHash)
  }
  return hashes
}
