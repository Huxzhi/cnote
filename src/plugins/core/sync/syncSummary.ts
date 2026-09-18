import type { PendingFileChange } from '../../../vault/adapters/opfsState.ts'
import type { SyncFileRevisionState } from './syncStorage.ts'

export function syncConflictPaths(pending: readonly PendingFileChange[], revisions: ReadonlyMap<string, SyncFileRevisionState>, providerId?: string, archiveRoots: readonly string[] = []): string[] {
  const dirty = new Set(pending.map(change => change.path))
  return [...revisions.values()].filter(record => record.providerId === providerId &&
    (record.base === null || ((dirty.has(record.path) || archiveRoots.some(root => record.path === root || record.path.startsWith(`${root}/`))) && record.remote !== record.base.remote)))
    .map(record => record.path).sort()
}
