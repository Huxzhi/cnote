import { OpfsVault } from '../../../vault/adapters/opfs.ts'
import type { FileStat } from '../../../vault/adapters/VaultAdapter.ts'
import type { RemoteFileEntry, RemoteFileSource } from './remoteProvider.ts'
import {
  readPendingArchiveChanges,
  readPendingFileChanges,
} from '../../../vault/adapters/opfsState.ts'
import {
  SyncRevisionStore,
  type SyncFileRevisionState,
} from './syncStorage.ts'

export interface SyncDownloadResult {
  downloaded: number
  skipped: number
  bytes: number
  conflicts: string[]
  configurationDownloaded: boolean
}

/** Pull-only bootstrap service. It never deletes or uploads user files. */
export class SyncDownloadService {
  private readonly vault: OpfsVault
  private readonly revisions: SyncRevisionStore

  constructor(vault: OpfsVault) {
    this.vault = vault
    this.revisions = new SyncRevisionStore(vault.cacheKey)
  }

  async download(source: RemoteFileSource): Promise<SyncDownloadResult> {
    this.vault.setRemoteSource(source)
    const remote = await this.vault.refreshRemoteFiles()
    const [previous, pendingFiles, pendingArchives] = await Promise.all([
      this.revisions.read(),
      readPendingFileChanges(this.vault.cacheKey),
      readPendingArchiveChanges(this.vault.cacheKey),
    ])
    const dirtyPaths = new Set(pendingFiles.map((change) => change.path))
    const dirtyArchiveRoots = pendingArchives.map((change) => change.root)
    let downloaded = 0
    let skipped = 0
    let bytes = 0
    let configurationDownloaded = false
    const conflicts: string[] = []
    const next = new Map<string, SyncFileRevisionState>()
    const remotePaths = new Set(remote.map((entry) => entry.path))

    for (const entry of [...remote].sort(compareDownloadOrder)) {
      const local = await this.vault.localStat(entry.path)
      const localRevision = fileRevision(local)
      const cached = previous.get(entry.path)
      const sameProvider = cached?.providerId === source.id
      const internal = entry.path.startsWith('.cnote/')
      const archiveDirty = dirtyArchiveRoots.some((root) =>
        entry.path === root || entry.path.startsWith(`${root}/`))
      const localChanged = dirtyPaths.has(entry.path) || archiveDirty

      if (sameProvider && cached) {
        const remoteChanged = entry.revision !== cached.base?.remote
        if (!localChanged && !remoteChanged) {
          skipped++
          next.set(entry.path, observedState(
            cached,
            localRevision,
            entry.revision,
          ))
          continue
        }
        if (localChanged) {
          if (remoteChanged) conflicts.push(entry.path)
          next.set(entry.path, observedState(
            cached,
            localRevision,
            entry.revision,
          ))
          continue
        }
      } else if (local) {
        conflicts.push(entry.path)
        next.set(entry.path, {
          path: entry.path,
          providerId: source.id,
          base: null,
          local: localRevision,
          remote: entry.revision,
          updatedAt: Date.now(),
        })
        continue
      }

      // OPFS is a sparse working copy. Ordinary remote files enter the logical
      // Vault through the persisted catalog and materialize only on read.
      if (!internal && !local) {
        skipped++
        next.set(entry.path, {
          path: entry.path,
          providerId: source.id,
          base: { local: null, remote: entry.revision },
          local: null,
          remote: entry.revision,
          updatedAt: Date.now(),
        })
        continue
      }

      const written = await this.vault.downloadRemoteFile(entry.path)
      const writtenRevision = fileRevision(written)
      next.set(entry.path, {
        path: entry.path,
        providerId: source.id,
        base: {
          local: writtenRevision,
          remote: entry.revision,
        },
        local: writtenRevision,
        remote: entry.revision,
        updatedAt: Date.now(),
      })
      downloaded++
      bytes += written.size
      if (entry.path.startsWith('.cnote/')) configurationDownloaded = true
    }

    // A missing remote path is recorded, but pull-only sync never deletes local data.
    for (const [path, cached] of previous) {
      if (cached.providerId !== source.id || remotePaths.has(path)) continue
      next.set(path, observedState(
        cached,
        fileRevision(await this.vault.localStat(path)),
        null,
      ))
    }

    await this.revisions.save(next)
    return {
      downloaded,
      skipped,
      bytes,
      conflicts: conflicts.sort(),
      configurationDownloaded,
    }
  }
}

function observedState(
  cached: SyncFileRevisionState,
  local: string | null,
  remote: string | null,
): SyncFileRevisionState {
  return {
    ...cached,
    local,
    remote,
    updatedAt: Date.now(),
  }
}

function fileRevision(stat: FileStat | null): string | null {
  if (!stat || stat.kind !== 'file') return null
  return stat.sourceRevision ?? `${stat.mtime}:${stat.size}`
}

function compareDownloadOrder(
  left: RemoteFileEntry,
  right: RemoteFileEntry,
): number {
  return downloadPriority(left.path) - downloadPriority(right.path) ||
    left.path.localeCompare(right.path)
}

function downloadPriority(path: string): number {
  if (path.endsWith('/HEAD.json')) return 2
  if (path.startsWith('.cnote/')) return 0
  return 1
}
