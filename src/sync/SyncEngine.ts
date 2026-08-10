import { Events } from '../events.ts'
import type { MetadataCache } from '../metadata/metadataCache.ts'
import type { VaultIndex } from '../vault/VaultIndex.ts'
import type { Vault } from '../vault/vault.ts'
import {
  dirname,
  isVaultInternalPath,
  splitPath,
} from '../vault/vault.ts'
import {
  getVaultRecordStore,
  type VaultRecord,
  type VaultRecordStore,
} from '../vault/VaultRecordStore.ts'
import {
  fileHashMap,
  planFileSync,
  type FileSyncOperation,
} from './fileSync.ts'
import {
  PortableIndexStore,
  type PortableFileEntry,
  type PortableChange,
  type PortableIndexSnapshot,
  type PortableMetadataEntry,
} from './portableIndex.ts'
import { scanVaultForSync } from './scanVault.ts'
import { SyncStateStore } from './SyncStateStore.ts'

export type SyncEngineState =
  | 'idle'
  | 'preparing'
  | 'scanning'
  | 'transferring'
  | 'publishing'
  | 'completed'
  | 'error'

export interface SyncTarget {
  /** Stable adapter/account/root identifier; persisted locally only as a hash. */
  id: string
  vault: Vault
}

export type SyncConflict = Extract<FileSyncOperation, { type: 'conflict' }>

export interface SyncResult {
  generation: number
  remoteGeneration?: number
  fileHead: string
  metadataHead: string
  changedPaths: string[]
  uploaded: number
  downloaded: number
  deleted: number
  conflicts: SyncConflict[]
}

export type SyncEngineEvents = {
  state: (state: SyncEngineState) => void
  dirty: (paths: readonly string[]) => void
  conflict: (conflicts: readonly SyncConflict[]) => void
  completed: (result: SyncResult) => void
  error: (error: unknown) => void
}

/**
 * Core sync coordinator. The active Vault is the working copy; an optional
 * target is another backend-neutral Vault (WebDAV, GitHub, etc.). File bodies
 * are reconciled by content hash while the portable index provides cold start.
 */
export class SyncEngine extends Events<SyncEngineEvents> {
  private vault: Vault | null = null
  private target: SyncTarget | null = null
  private readonly vaultIndex: VaultIndex
  private readonly metadataCache: MetadataCache
  private unsubscribers: Array<() => void> = []
  private dirtyPaths = new Set<string>()
  private recordStore: VaultRecordStore | null = null
  private outboxReady: Promise<void> = Promise.resolve()
  private vaultGeneration = 0
  private running: Promise<SyncResult> | null = null
  private currentState: SyncEngineState = 'idle'

  constructor(vaultIndex: VaultIndex, metadataCache: MetadataCache) {
    super()
    this.vaultIndex = vaultIndex
    this.metadataCache = metadataCache
  }

  setVault(vault: Vault | null): void {
    this.unbindVault()
    const generation = ++this.vaultGeneration
    this.vault = vault
    this.dirtyPaths.clear()
    this.recordStore = null
    this.outboxReady = Promise.resolve()
    if (!vault) {
      this.setState('idle')
      return
    }
    const recordStore = getVaultRecordStore(vault.cacheKey)
    this.recordStore = recordStore
    this.outboxReady = recordStore.pending().then((records) => {
      if (
        this.vaultGeneration !== generation ||
        this.recordStore !== recordStore
      )
        return
      for (const record of records) this.dirtyPaths.add(record.path)
      this.trigger('dirty', this.getDirtyPaths())
    })
    this.unsubscribers = [
      vault.on('create', (path) => this.markDirty(path)),
      vault.on('modify', (path) => this.markDirty(path)),
      vault.on('delete', (path) => this.markDirty(path)),
      vault.on('rename', (oldPath, newPath) => {
        this.markDirty(oldPath)
        this.markDirty(newPath)
      }),
    ]
  }

  setTarget(target: SyncTarget | null): void {
    if (!target) {
      this.target = null
      return
    }
    if (target.id.trim() === '') throw new Error('Sync target id is required')
    this.target = target
  }

  getTarget(): SyncTarget | null {
    return this.target
  }

  getState(): SyncEngineState {
    return this.currentState
  }

  getDirtyPaths(): readonly string[] {
    return [...this.dirtyPaths].sort()
  }

  sync(): Promise<SyncResult> {
    if (this.running) return this.running
    const run = this.runSync()
    this.running = run
    const clearRunning = () => {
      if (this.running === run) this.running = null
    }
    void run.then(clearRunning, clearRunning)
    return run
  }

  dispose(): void {
    this.unbindVault()
    this.vault = null
    this.target = null
    this.recordStore = null
    this.outboxReady = Promise.resolve()
    this.dirtyPaths.clear()
    this.setState('idle')
  }

  private async runSync(): Promise<SyncResult> {
    const vault = this.vault
    if (!vault) throw new Error('SyncEngine has no active Vault')
    try {
      this.setState('preparing')
      await this.outboxReady
      await this.refreshDirtyFromOutbox()
      const capturedDirty = this.getDirtyPaths()
      if (capturedDirty.length > 0) {
        await this.vaultIndex.refreshDirs(
          capturedDirty.map((path) => dirname(path)),
        )
      }
      await this.vaultIndex.whenSettled()
      await this.metadataCache.rebuild()
      await this.metadataCache.whenIdle()
      await this.materializeContentHashes(vault)
      await this.vaultIndex.flush()

      let files = this.buildFiles()
      let metadata = this.buildMetadata()
      const target = this.target
      let operations: FileSyncOperation[] = []
      let remoteSnapshot: PortableIndexSnapshot | null = null
      let remoteFiles: PortableFileEntry[] = []
      let remoteMetadata: PortableMetadataEntry[] = []
      let stateStore: SyncStateStore | null = null

      if (target && target.vault !== vault) {
        this.setState('scanning')
        const remoteStore = new PortableIndexStore(target.vault)
        remoteSnapshot = await remoteStore.load()
        remoteFiles = await scanVaultForSync(
          target.vault,
          remoteSnapshot?.files,
        )
        stateStore = new SyncStateStore(vault, target.id)
        const baseHashes = await stateStore.load()
        operations = planFileSync(files, remoteFiles, baseHashes)
        const conflicts = operations.filter(
          (operation): operation is SyncConflict =>
            operation.type === 'conflict',
        )
        if (conflicts.length > 0) this.trigger('conflict', conflicts)

        this.setState('transferring')
        const knownRemoteContent = await this.applyOperations(
          vault,
          target.vault,
          files,
          remoteFiles,
          operations,
        )
        const localOperations = operations.filter((operation) =>
          operation.type === 'download' ||
          operation.type === 'delete-local')
        if (localOperations.length > 0) {
          await this.vaultIndex.refreshDirs(
            localOperations.map((operation) => dirname(operation.path)),
          )
          await this.metadataCache.rebuild()
          await this.metadataCache.whenIdle()
          await this.materializeContentHashes(vault)
          await this.vaultIndex.flush()
          files = this.buildFiles()
          metadata = this.buildMetadata()
        }
        remoteFiles = await scanVaultForSync(
          target.vault,
          remoteFiles,
          knownRemoteContent,
        )
        remoteMetadata = metadataForRemote(
          remoteFiles,
          metadata,
          remoteSnapshot?.metadata ?? [],
          new Set(conflicts.map((conflict) => conflict.path)),
        )
      }

      this.setState('publishing')
      await this.metadataCache.flush()
      await this.vaultIndex.flush()
      const recordStore = this.recordStore ?? getVaultRecordStore(vault.cacheKey)
      const recordSnapshot = await recordStore.load()
      const publishedOutbox = await recordStore.pending()
      const portableRecords = joinMetadataForExport(
        recordSnapshot.records,
        this.buildMetadata(),
      )
      const recordsByPath = new Map(
        portableRecords.map((record) => [record.path, record]),
      )
      const publishedRecords = publishedOutbox.filter((operation) =>
        operation.operation === 'remove' || recordsByPath.has(operation.path))
      const changes: PortableChange[] = publishedRecords.map((operation) => {
        if (operation.operation === 'remove')
          return { type: 'remove', path: operation.path }
        return {
          type: 'set',
          path: operation.path,
          value: recordsByPath.get(operation.path)!,
        }
      })
      const localIndex = new PortableIndexStore(vault)
      const snapshot = await localIndex.publishDelta(
        changes,
        portableRecords,
      )
      // If HEAD advanced after startup, retain its non-local paths in IndexedDB
      // before conditionally acknowledging the revisions we just exported.
      await this.metadataCache.mergePortableMetadata(snapshot.metadata)
      await recordStore.mergePortable(snapshot.records, snapshot.headHash)
      await recordStore.acknowledgePublished(
        publishedRecords,
        snapshot.headHash,
      )
      let remotePublished: PortableIndexSnapshot | null = null
      if (target && target.vault !== vault) {
        remotePublished = await new PortableIndexStore(target.vault)
          .publishSnapshot(
          remoteFiles,
          remoteMetadata,
          )
        if (stateStore) {
          const nextBase = convergedBase(
            files,
            remoteFiles,
            operations,
            await stateStore.load(),
          )
          await stateStore.save(nextBase)
        }
      }
      const acknowledged = [
        ...publishedRecords.map((record) => record.path),
        ...operations
          .filter((operation) => operation.type !== 'conflict')
          .map((operation) => operation.path),
      ]
      await this.refreshDirtyFromOutbox()
      const result = resultOf(
        snapshot,
        remotePublished,
        acknowledged,
        operations,
      )
      this.setState('completed')
      this.trigger('completed', result)
      return result
    } catch (error) {
      this.setState('error')
      this.trigger('error', error)
      throw error
    } finally {
      queueMicrotask(() => {
        if (this.currentState === 'completed' || this.currentState === 'error')
          this.setState('idle')
      })
    }
  }

  private buildFiles(): PortableFileEntry[] {
    return this.vaultIndex
      .getEntries()
      .map((entry) => ({
        path: entry.path,
        name: entry.name,
        kind: entry.kind,
        mtime: entry.stat.mtime,
        size: entry.stat.size,
        ...(entry.stat.sourceRevision
          ? { sourceRevision: entry.stat.sourceRevision }
          : {}),
        ...(entry.contentHash ? { contentHash: entry.contentHash } : {}),
      }))
      .sort((left, right) => left.path.localeCompare(right.path))
  }

  private buildMetadata(): PortableMetadataEntry[] {
    return this.metadataCache
      .getMarkdownFiles()
      .map((entry) => ({
        path: entry.path,
        contentHash: entry.contentHash,
        frontmatter: entry.frontmatter,
        aliases: entry.aliases,
        links: entry.links,
        tags: entry.tags,
        lists: entry.lists,
      }))
      .sort((left, right) => left.path.localeCompare(right.path))
  }

  /**
   * Metadata parsing already hashes Markdown. Other file types are read only
   * when VaultIndex has no reusable hash, which is the initial import or after
   * the adapter reports a changed mtime/size identity.
   */
  private async materializeContentHashes(vault: Vault): Promise<void> {
    const entries = this.vaultIndex
      .getEntries()
      .filter((entry) => entry.kind === 'file' && !entry.contentHash)
    await mapLimit(entries, 4, async (entry) => {
      const content = await vault.readBinary(entry.path)
      const contentHash = await hashBytes(content)
      if (!this.vaultIndex.setContentHash(entry.path, contentHash, entry.stat))
        throw new Error(`File changed while hashing: ${entry.path}`)
    })
  }

  private async applyOperations(
    localVault: Vault,
    remoteVault: Vault,
    localFiles: readonly PortableFileEntry[],
    remoteFiles: readonly PortableFileEntry[],
    operations: readonly FileSyncOperation[],
  ): Promise<Map<string, { hash: string; size: number }>> {
    const localByPath = new Map(localFiles.map((entry) => [entry.path, entry]))
    const remoteByPath = new Map(remoteFiles.map((entry) => [entry.path, entry]))
    const knownRemoteContent = new Map<
      string,
      { hash: string; size: number }
    >()
    for (const operation of operations) {
      switch (operation.type) {
        case 'upload': {
          const entry = localByPath.get(operation.path)
          if (!entry?.contentHash) throw new Error(`Missing local hash: ${operation.path}`)
          await ensureParentDirs(remoteVault, operation.path)
          const content = await localVault.readBinary(operation.path)
          if ((await hashBytes(content)) !== entry.contentHash)
            throw new Error(`Local file changed during sync: ${operation.path}`)
          await remoteVault.writeBinary(operation.path, content)
          knownRemoteContent.set(operation.path, {
            hash: entry.contentHash,
            size: content.byteLength,
          })
          break
        }
        case 'download': {
          const entry = remoteByPath.get(operation.path)
          if (!entry?.contentHash) throw new Error(`Missing remote hash: ${operation.path}`)
          await ensureParentDirs(localVault, operation.path)
          const content = await remoteVault.readBinary(operation.path)
          if ((await hashBytes(content)) !== entry.contentHash)
            throw new Error(`Remote file changed during sync: ${operation.path}`)
          await localVault.writeBinary(operation.path, content)
          break
        }
        case 'delete-local':
          if (await localVault.stat(operation.path))
            await localVault.remove(operation.path)
          break
        case 'delete-remote':
          if (await remoteVault.stat(operation.path))
            await remoteVault.remove(operation.path)
          break
        case 'conflict':
          break
      }
    }
    return knownRemoteContent
  }

  private markDirty(path: string): void {
    if (isVaultInternalPath(path)) return
    this.dirtyPaths.add(path)
    this.trigger('dirty', this.getDirtyPaths())
  }

  private async refreshDirtyFromOutbox(): Promise<void> {
    const store = this.recordStore
    if (!store) return
    const records = await store.pending()
    if (this.recordStore !== store) return
    this.dirtyPaths = new Set(records.map((record) => record.path))
    this.trigger('dirty', this.getDirtyPaths())
  }

  private setState(state: SyncEngineState): void {
    if (this.currentState === state) return
    this.currentState = state
    this.trigger('state', state)
  }

  private unbindVault(): void {
    for (const unsubscribe of this.unsubscribers) unsubscribe()
    this.unsubscribers = []
  }
}

function resultOf(
  snapshot: PortableIndexSnapshot,
  remote: PortableIndexSnapshot | null,
  changedPaths: readonly string[],
  operations: readonly FileSyncOperation[],
): SyncResult {
  const uniqueChangedPaths = [...new Set(changedPaths)].sort()
  return {
    generation: snapshot.head.generation,
    ...(remote ? { remoteGeneration: remote.head.generation } : {}),
    fileHead: snapshot.head.head,
    metadataHead: snapshot.head.head,
    changedPaths: uniqueChangedPaths,
    uploaded: countOperations(operations, 'upload'),
    downloaded: countOperations(operations, 'download'),
    deleted:
      countOperations(operations, 'delete-local') +
      countOperations(operations, 'delete-remote'),
    conflicts: operations.filter(
      (operation): operation is SyncConflict =>
        operation.type === 'conflict',
    ),
  }
}

async function hashBytes(content: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    Uint8Array.from(content).buffer,
  )
  return [...new Uint8Array(digest)]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')
}

async function mapLimit<T>(
  values: readonly T[],
  limit: number,
  mapper: (value: T) => Promise<void>,
): Promise<void> {
  let cursor = 0
  const workers = Array.from(
    { length: Math.min(Math.max(1, limit), values.length) },
    async () => {
      while (cursor < values.length) await mapper(values[cursor++])
    },
  )
  await Promise.all(workers)
}

function metadataForRemote(
  remoteFiles: readonly PortableFileEntry[],
  localMetadata: readonly PortableMetadataEntry[],
  previousRemoteMetadata: readonly PortableMetadataEntry[],
  conflicts: ReadonlySet<string>,
): PortableMetadataEntry[] {
  const fileHashes = fileHashMap(remoteFiles)
  const local = new Map(localMetadata.map((entry) => [entry.path, entry]))
  const previous = new Map(
    previousRemoteMetadata.map((entry) => [entry.path, entry]),
  )
  const result: PortableMetadataEntry[] = []
  for (const [path, contentHash] of fileHashes) {
    const candidate = conflicts.has(path)
      ? previous.get(path)
      : local.get(path)
    if (candidate?.contentHash === contentHash) result.push(candidate)
  }
  return result.sort((left, right) => left.path.localeCompare(right.path))
}

/** Joins the two IndexedDB stores only at the portable export boundary. */
function joinMetadataForExport(
  records: readonly VaultRecord[],
  metadata: readonly PortableMetadataEntry[],
) {
  const metadataByPath = new Map(metadata.map((value) => [value.path, value]))
  return records.map(({ localRevision: _localRevision, ...record }) => {
    const cached = metadataByPath.get(record.path)
    if (!cached || cached.contentHash !== record.contentHash) return record
    return {
      ...record,
      metadata: {
        frontmatter: cached.frontmatter,
        aliases: cached.aliases,
        links: cached.links,
        tags: cached.tags,
        lists: cached.lists,
      },
    }
  })
}

function convergedBase(
  localFiles: readonly PortableFileEntry[],
  remoteFiles: readonly PortableFileEntry[],
  operations: readonly FileSyncOperation[],
  previous: ReadonlyMap<string, string>,
): Map<string, string> {
  const local = fileHashMap(localFiles)
  const remote = fileHashMap(remoteFiles)
  const conflictPaths = new Set(
    operations
      .filter((operation) => operation.type === 'conflict')
      .map((operation) => operation.path),
  )
  const next = new Map<string, string>()
  for (const path of new Set([...local.keys(), ...remote.keys()])) {
    const hash = local.get(path)
    if (hash && hash === remote.get(path)) next.set(path, hash)
  }
  for (const path of conflictPaths) {
    const hash = previous.get(path)
    if (hash) next.set(path, hash)
  }
  return next
}

async function ensureParentDirs(vault: Vault, path: string): Promise<void> {
  let current = ''
  for (const segment of splitPath(dirname(path))) {
    current = current ? `${current}/${segment}` : segment
    const stat = await vault.stat(current)
    if (!stat) await vault.mkdir(current)
    else if (stat.kind !== 'folder')
      throw new Error(`Sync parent is not a folder: ${current}`)
  }
}

function countOperations(
  operations: readonly FileSyncOperation[],
  type: FileSyncOperation['type'],
): number {
  return operations.filter((operation) => operation.type === type).length
}
