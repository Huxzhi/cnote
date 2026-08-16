import {
  basename,
  dirname,
  type FileStat,
  type ScannedVaultEntry,
  type VaultDirectoryBatch,
  type VaultEntry,
} from '../vault.ts'
import { isIndexPathStructurallyValid } from './filters.ts'

export interface IndexedVaultEntry extends VaultEntry {
  stat: FileStat
  /** SHA-256 of file content when it has been computed by a content consumer. */
  contentHash?: string
}

export interface PersistedVaultIndexEntry {
  name: string
  path: string
  kind: 'file' | 'folder'
  mtime: number
  size: number
  sourceRevision?: string
  contentHash?: string
}

export interface PersistedVaultIndexSnapshot {
  entries: PersistedVaultIndexEntry[]
}

export interface DirectoryChange {
  structureDirs: string[]
  entryPaths: string[]
}

export const EMPTY_DIRECTORY_CHANGE: DirectoryChange = {
  structureDirs: [],
  entryPaths: [],
}

export function createSnapshot(
  entries: ReadonlyMap<string, IndexedVaultEntry>,
): PersistedVaultIndexSnapshot {
  return {
    entries: [...entries.values()]
      .sort((left, right) => left.path.localeCompare(right.path))
      .map((entry) => ({
        name: entry.name,
        path: entry.path,
        kind: entry.kind,
        mtime: entry.stat.mtime,
        size: entry.stat.size,
        ...(entry.stat.sourceRevision
          ? { sourceRevision: entry.stat.sourceRevision }
          : {}),
        ...(entry.contentHash ? { contentHash: entry.contentHash } : {}),
      })),
  }
}

export function snapshotFromBatches(
  batches: readonly VaultDirectoryBatch[],
  current: ReadonlyMap<string, IndexedVaultEntry>,
): PersistedVaultIndexSnapshot {
  const entries = new Map<string, IndexedVaultEntry>()
  for (const batch of batches) {
    for (const entry of batch.entries) {
      entries.set(
        entry.path,
        retainContentHash(entry, current.get(entry.path)),
      )
    }
  }
  return createSnapshot(entries)
}

export function parseSnapshot(
  value: unknown,
): PersistedVaultIndexSnapshot | null {
  if (!isRecord(value) || !Array.isArray(value.entries)) return null
  const seen = new Set<string>()
  const entries: PersistedVaultIndexSnapshot['entries'] = []
  for (const candidate of value.entries) {
    if (!isRecord(candidate)) return null
    const {
      name,
      path,
      kind,
      mtime,
      size,
      sourceRevision,
      contentHash,
    } = candidate
    if (
      typeof name !== 'string' ||
      typeof path !== 'string' ||
      (kind !== 'file' && kind !== 'folder') ||
      typeof mtime !== 'number' ||
      !Number.isFinite(mtime) ||
      mtime < 0 ||
      typeof size !== 'number' ||
      !Number.isFinite(size) ||
      size < 0 ||
      (sourceRevision !== undefined &&
        typeof sourceRevision !== 'string') ||
      path === '' ||
      basename(path) !== name ||
      !isIndexPathStructurallyValid(path) ||
      seen.has(path) ||
      (contentHash !== undefined &&
        (kind !== 'file' || !isContentHash(contentHash)))
    ) return null
    seen.add(path)
    entries.push({
      name,
      path,
      kind,
      mtime,
      size,
      ...(typeof sourceRevision === 'string' ? { sourceRevision } : {}),
      ...(typeof contentHash === 'string' ? { contentHash } : {}),
    })
  }
  const folders = new Set(
    entries.filter((entry) => entry.kind === 'folder').map((entry) => entry.path),
  )
  if (entries.some((entry) => dirname(entry.path) !== '' &&
    !folders.has(dirname(entry.path)))) return null
  return { entries }
}

export function buildMaps(snapshot: PersistedVaultIndexSnapshot): {
  entries: Map<string, IndexedVaultEntry>
  children: Map<string, IndexedVaultEntry[]>
} {
  const entries = new Map<string, IndexedVaultEntry>()
  const children = new Map<string, IndexedVaultEntry[]>([['', []]])
  for (const persisted of snapshot.entries) {
    const entry: IndexedVaultEntry = {
      name: persisted.name,
      path: persisted.path,
      kind: persisted.kind,
      stat: {
        kind: persisted.kind,
        mtime: persisted.mtime,
        size: persisted.size,
        ...(persisted.sourceRevision
          ? { sourceRevision: persisted.sourceRevision }
          : {}),
      },
      ...(persisted.contentHash
        ? { contentHash: persisted.contentHash }
        : {}),
    }
    entries.set(entry.path, entry)
    const siblings = children.get(dirname(entry.path)) ?? []
    siblings.push(entry)
    children.set(dirname(entry.path), siblings)
    if (entry.kind === 'folder' && !children.has(entry.path))
      children.set(entry.path, [])
  }
  for (const [dir, values] of children)
    children.set(dir, sortEntries(values))
  return { entries, children }
}

export function changedDirectoryState(
  current: ReadonlyMap<string, readonly IndexedVaultEntry[]>,
  next: ReadonlyMap<string, readonly IndexedVaultEntry[]>,
): DirectoryChange {
  const changes: DirectoryChange[] = []
  for (const dir of new Set([...current.keys(), ...next.keys()])) {
    const left = current.get(dir) ?? []
    const right = next.get(dir) ?? []
    changes.push(classifyDirectoryChange(dir, left, right))
  }
  return mergeDirectoryChanges(changes)
}

export function classifyDirectoryChange(
  dir: string,
  current: readonly IndexedVaultEntry[],
  next: readonly IndexedVaultEntry[],
): DirectoryChange {
  if (
    current.length !== next.length ||
    current.some((entry, index) =>
      !sameDirectoryEntry(entry, next[index]))
  ) return { structureDirs: [dir], entryPaths: [] }
  const entryPaths = current
    .filter((entry, index) => !sameEntry(entry, next[index]))
    .map((entry) => entry.path)
  return entryPaths.length > 0
    ? { structureDirs: [], entryPaths }
    : EMPTY_DIRECTORY_CHANGE
}

export function mergeDirectoryChanges(
  changes: readonly DirectoryChange[],
): DirectoryChange {
  return {
    structureDirs: [...new Set(changes.flatMap((change) =>
      change.structureDirs))],
    entryPaths: [...new Set(changes.flatMap((change) =>
      change.entryPaths))],
  }
}

export function sameDirectoryEntry(
  left: IndexedVaultEntry,
  right: IndexedVaultEntry | undefined,
): boolean {
  return !!right &&
    left.path === right.path &&
    left.name === right.name &&
    left.kind === right.kind
}

export function sameEntry(
  left: IndexedVaultEntry,
  right: IndexedVaultEntry | undefined,
): boolean {
  return !!right &&
    left.path === right.path &&
    left.kind === right.kind &&
    left.stat.mtime === right.stat.mtime &&
    left.stat.size === right.stat.size &&
    left.stat.sourceRevision === right.stat.sourceRevision &&
    left.contentHash === right.contentHash
}

export function retainContentHash(
  scanned: ScannedVaultEntry,
  previous: IndexedVaultEntry | undefined,
): IndexedVaultEntry {
  if (
    previous?.kind === 'file' &&
    scanned.kind === 'file' &&
    previous.stat.kind === 'file' &&
    scanned.stat.kind === 'file' &&
    sameFileIdentity(previous.stat, scanned.stat) &&
    previous.contentHash
  ) return { ...scanned, contentHash: previous.contentHash }
  return scanned
}

/**
 * Fast file identity check used before reusing a content hash.
 * Adapter-native revisions are stronger than filesystem timestamps; otherwise
 * mtime + size is the inexpensive fallback identity.
 */
export function sameFileIdentity(left: FileStat, right: FileStat): boolean {
  if (
    left.sourceRevision !== undefined ||
    right.sourceRevision !== undefined
  ) {
    return left.sourceRevision === right.sourceRevision &&
      left.size === right.size
  }
  return left.mtime === right.mtime && left.size === right.size
}

export function sortEntries<T extends VaultEntry>(entries: readonly T[]): T[] {
  return [...entries].sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === 'folder' ? -1 : 1
    return left.name.localeCompare(right.name)
  })
}

export function isContentHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
