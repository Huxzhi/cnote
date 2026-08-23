import { DeviceMapStore } from '../../../storage/IndexedDb.ts'
import { OpfsVault } from '../../../vault/adapters/opfs.ts'
import type { FileStat } from '../../../vault/adapters/VaultAdapter.ts'
import type { RemoteFileEntry, RemoteFileSource } from './remoteProvider.ts'

const REVISION_COLLECTION = 'device-sync-revisions'

export interface SyncRevisionBase {
  /** Revision of the OPFS file when both sides were last accepted as equal. */
  local: string | null
  /** Provider-native revision accepted at the same point. */
  remote: string | null
}

/** Device-local three-way state. It is never written into the Vault. */
export interface SyncFileRevisionState {
  path: string
  providerId: string
  base: SyncRevisionBase | null
  local: string | null
  remote: string | null
  updatedAt: number
}

export interface SyncDownloadResult {
  downloaded: number
  skipped: number
  bytes: number
  conflicts: string[]
  configurationDownloaded: boolean
}

export class SyncRevisionStore {
  private readonly storage: DeviceMapStore

  constructor(vaultKey: string) {
    this.storage = new DeviceMapStore(vaultKey)
  }

  async read(): Promise<Map<string, SyncFileRevisionState>> {
    const values = await this.storage.read<unknown>(REVISION_COLLECTION)
    if ([...values].every(([path, value]) =>
      isSyncFileRevisionState(value) && value.path === path))
      return values as Map<string, SyncFileRevisionState>
    // Device sync state is disposable. Old or invalid formats are rebuilt.
    await this.storage.remove(REVISION_COLLECTION)
    return new Map()
  }

  save(values: ReadonlyMap<string, SyncFileRevisionState>): Promise<void> {
    return this.storage.save(REVISION_COLLECTION, values, { journal: false })
  }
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
    const previous = await this.revisions.read()
    let downloaded = 0
    let skipped = 0
    let bytes = 0
    let configurationDownloaded = false
    const conflicts: string[] = []
    const next = new Map<string, SyncFileRevisionState>()
    const remotePaths = new Set(remote.map((entry) => entry.path))

    for (const entry of [...remote].sort(compareDownloadOrder)) {
      const local = await this.vault.stat(entry.path)
      const localRevision = fileRevision(local)
      const cached = previous.get(entry.path)
      const sameProvider = cached?.providerId === source.id

      if (sameProvider && cached) {
        const localChanged = localRevision !== cached.base?.local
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
          conflicts.push(entry.path)
          next.set(entry.path, observedState(
            cached,
            localRevision,
            entry.revision,
          ))
          continue
        }
      } else if (local && !entry.path.startsWith('.cnote/')) {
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
        fileRevision(await this.vault.stat(path)),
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

function isSyncFileRevisionState(
  value: unknown,
): value is SyncFileRevisionState {
  if (!isRecord(value)) return false
  return typeof value.path === 'string' &&
    typeof value.providerId === 'string' &&
    isNullableString(value.local) &&
    isNullableString(value.remote) &&
    typeof value.updatedAt === 'number' &&
    (value.base === null || (
      isRecord(value.base) &&
      isNullableString(value.base.local) &&
      isNullableString(value.base.remote)
    ))
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
