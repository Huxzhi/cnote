import {
  type DeviceEntryChange,
  IndexedEntryDatabase,
} from './IndexedDb.ts'
import { isUserVaultPath } from '../../vault/vault.ts'

/** Value stored in the single path -> entry Map. */
export interface VaultPathRecord {
  path: string
  name: string
  kind: 'file' | 'folder'
  mtime: number
  size: number
  sourceRevision?: string
  contentHash?: string
}

export interface ArchiveRecordState {
  archiveHeadHash?: string
}

export interface ArchiveRecordSnapshot {
  records: VaultPathRecord[]
  state: ArchiveRecordState
}

const stores = new Map<string, PathEntryStore>()
const PATH_COLLECTION = 'path'

export function getPathEntryStore(vaultKey: string): PathEntryStore {
  let store = stores.get(vaultKey)
  if (!store) {
    store = new PathEntryStore(vaultKey)
    stores.set(vaultKey, store)
  }
  return store
}

/** Thin Vault mapping over the generic named-Map database. */
export class PathEntryStore {
  private readonly database: IndexedEntryDatabase
  private queue: Promise<unknown> = Promise.resolve()

  constructor(vaultKey: string) {
    this.database = new IndexedEntryDatabase(vaultKey)
  }

  async load(): Promise<ArchiveRecordSnapshot> {
    await this.queue
    return this.loadUnqueued()
  }

  /** Imports a changed file HEAD and replays unexported local key changes. */
  mergeSnapshot(
    remote: readonly VaultPathRecord[],
    archiveHeadHash: string,
  ): Promise<void> {
    return this.enqueue(async () => {
      const local = await this.loadUnqueued()
      if (local.state.archiveHeadHash === archiveHeadHash) return
      const pending = await this.database.changes()
      const localByPath = new Map(local.records.map((record) => [record.path, record]))
      const merged = new Map<string, VaultPathRecord>()
      for (const value of remote) {
        if (!isVaultPathRecord(value)) continue
        const normalized = normalizePathRecord(value)
        merged.set(normalized.path, normalized)
      }
      for (const operation of pending) {
        if (operation.collection !== PATH_COLLECTION) continue
        if (operation.operation === 'remove') merged.delete(operation.key)
        else {
          const value = localByPath.get(operation.key)
          if (value) merged.set(operation.key, value)
        }
      }
      await this.database.save(PATH_COLLECTION, merged, {
        journal: false,
        state: { archiveHeadHash } satisfies ArchiveRecordState,
      })
    })
  }

  async pending(): Promise<DeviceEntryChange[]> {
    await this.queue
    return (await this.database.changes()).sort(compareEntryChange)
  }

  async acknowledgePublished(
    published: readonly {
      collection: string
      key: string
      localRevision: number
    }[],
    archiveHeadHash: string,
  ): Promise<void> {
    await this.enqueue(async () => {
      await this.database.acknowledge(published)
      await this.database.writeState({
        archiveHeadHash,
      } satisfies ArchiveRecordState)
    })
  }

  clear(): Promise<void> {
    return this.enqueue(() =>
      this.database.save(PATH_COLLECTION, new Map(), {
        journal: false,
        state: {},
      }))
  }

  flush(): Promise<unknown> {
    return this.queue
  }

  private async loadUnqueued(): Promise<ArchiveRecordSnapshot> {
    const raw = await this.database.read(PATH_COLLECTION)
    const records: VaultPathRecord[] = []
    for (const [key, value] of raw) {
      if (!isVaultPathRecord(value) || value.path !== key) continue
      records.push(normalizePathRecord(value))
    }
    return {
      records: records.sort(comparePath),
      state: parseState(await this.database.readState()),
    }
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation, operation)
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }
}

function parseState(value: unknown): ArchiveRecordState {
  if (!isRecord(value)) return {}
  const headHash = isHash(value.archiveHeadHash)
    ? value.archiveHeadHash
    : null
  return headHash ? { archiveHeadHash: headHash } : {}
}

export function isVaultPathRecord(value: unknown): value is VaultPathRecord {
  return isRecord(value) &&
    isUserVaultPath(value.path) &&
    typeof value.name === 'string' &&
    (value.kind === 'file' || value.kind === 'folder') &&
    typeof value.mtime === 'number' &&
    typeof value.size === 'number' &&
    (value.sourceRevision === undefined || typeof value.sourceRevision === 'string') &&
    (value.contentHash === undefined || isHash(value.contentHash))
}

function normalizePathRecord(value: VaultPathRecord): VaultPathRecord {
  return {
    path: value.path,
    name: value.name,
    kind: value.kind,
    mtime: value.mtime,
    size: value.size,
    ...(value.sourceRevision ? { sourceRevision: value.sourceRevision } : {}),
    ...(value.contentHash ? { contentHash: value.contentHash } : {}),
  }
}

function isHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function comparePath<T extends { path: string }>(left: T, right: T): number {
  return left.path.localeCompare(right.path)
}

function compareEntryChange(
  left: DeviceEntryChange,
  right: DeviceEntryChange,
): number {
  return left.collection.localeCompare(right.collection) ||
    left.key.localeCompare(right.key)
}
