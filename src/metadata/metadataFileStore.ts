import type { MetadataIndexCollection } from './index/MetadataIndexState.ts'
import { isUserVaultPath } from '../vault/adapters/VaultAdapter.ts'

export interface StoredFileCacheEntry {
  path: string
  mtime: number
  size: number
  hash?: string
}

/** Persisted path -> content identity records owned by MetadataCache. */
export class MetadataFileStore {
  private readonly collection: MetadataIndexCollection<StoredFileCacheEntry>

  constructor(collection: MetadataIndexCollection<StoredFileCacheEntry>) {
    this.collection = collection
  }

  load(): StoredFileCacheEntry[] {
    const valid = new Map<string, StoredFileCacheEntry>()
    for (const [path, value] of this.collection.read()) {
      if (isStoredFileCacheEntry(value) && value.path === path)
        valid.set(path, value)
    }
    if (valid.size !== this.collection.read().size)
      this.collection.replace(valid, { journal: false })
    return [...valid.values()].sort((left, right) =>
      left.path.localeCompare(right.path))
  }

  save(entries: readonly StoredFileCacheEntry[], journal = true): void {
    this.collection.replace(
      new Map(entries.map((entry) => [entry.path, entry])),
      { journal },
    )
  }

  clear(): void {
    this.collection.clear({ journal: false })
  }
}

export function isStoredFileCacheEntry(
  value: unknown,
): value is StoredFileCacheEntry {
  if (!isRecord(value)) return false
  return (
    isUserVaultPath(value.path) &&
    isNonNegativeNumber(value.mtime) &&
    isNonNegativeNumber(value.size) &&
    (value.hash === undefined || isContentHash(value.hash))
  )
}

function isContentHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
