import { IndexedEntryDatabase } from '../../lib/db/index.ts'
import { basename, isUserVaultPath } from '../vault.ts'

export interface CachedVaultIndexEntry {
  name: string
  path: string
  kind: 'file' | 'folder'
  mtime: number
  size: number
  sourceRevision?: string
  contentHash?: string
}

const caches = new Map<string, VaultIndexCache>()
const PATH_COLLECTION = 'path'

/** Returns the device-local, rebuildable snapshot cache for one Vault. */
export function getVaultIndexCache(vaultKey: string): VaultIndexCache {
  let cache = caches.get(vaultKey)
  if (!cache) {
    cache = new VaultIndexCache(vaultKey)
    caches.set(vaultKey, cache)
  }
  return cache
}

/** Persists only the rebuildable file-tree and content-identity snapshot. */
export class VaultIndexCache {
  private queue: Promise<unknown> = Promise.resolve()
  private readonly database: IndexedEntryDatabase

  constructor(vaultKey: string) {
    this.database = new IndexedEntryDatabase(vaultKey)
  }

  async load(): Promise<CachedVaultIndexEntry[]> {
    await this.queue
    const raw = await this.database.read(PATH_COLLECTION)
    const entries = [...raw]
      .filter((entry): entry is [string, CachedVaultIndexEntry] =>
        isCachedVaultIndexEntry(entry[1]) && entry[1].path === entry[0])
      .map(([, value]) => value)
      .sort(comparePath)
    if (entries.length !== raw.size)
      await this.database.save(
        PATH_COLLECTION,
        new Map(entries.map((entry) => [entry.path, entry])),
        { journal: false },
      )
    return entries
  }

  save(entries: readonly CachedVaultIndexEntry[]): Promise<void> {
    return this.enqueue(() => {
      const values = entries.filter((entry) => isUserVaultPath(entry.path))
      return this.database.save(
        PATH_COLLECTION,
        new Map(values.map((entry) => [entry.path, entry])),
      )
    })
  }

  clear(): Promise<void> {
    return this.enqueue(() =>
      this.database.save(PATH_COLLECTION, new Map(), { journal: false }))
  }

  flush(): Promise<unknown> {
    return this.queue
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation, operation)
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }
}

export function isCachedVaultIndexEntry(
  value: unknown,
): value is CachedVaultIndexEntry {
  if (!isRecord(value)) return false
  return (
    typeof value.path === 'string' &&
    isUserVaultPath(value.path) &&
    typeof value.name === 'string' &&
    basename(value.path) === value.name &&
    (value.kind === 'file' || value.kind === 'folder') &&
    typeof value.mtime === 'number' &&
    Number.isFinite(value.mtime) &&
    value.mtime >= 0 &&
    typeof value.size === 'number' &&
    Number.isFinite(value.size) &&
    value.size >= 0 &&
    (value.sourceRevision === undefined ||
      typeof value.sourceRevision === 'string') &&
    (value.contentHash === undefined ||
      (value.kind === 'file' && isContentHash(value.contentHash)))
  )
}

function isContentHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function comparePath<T extends { path: string }>(left: T, right: T): number {
  return left.path.localeCompare(right.path)
}
