import type {
  ScannedVaultEntry,
  VaultDirectoryBatch,
  VaultEntry,
} from '../vault/vault.ts'
import type { SyncFileEntry } from './fileSync.ts'
import type { SyncFileStore } from './SyncFileStore.ts'

const SCAN_CONCURRENCY = 8
const HASH_CONCURRENCY = 4

/**
 * Lists every visible entry but reads bodies only when the previous portable
 * index cannot prove that the native revision or mtime+size is unchanged.
 * WebDAV/GitHub adapters can implement scanAll() as one batched remote listing.
 */
export async function scanVaultForSync(
  vault: SyncFileStore,
  previous: readonly SyncFileEntry[] = [],
  knownContent: ReadonlyMap<string, { hash: string; size: number }> = new Map(),
): Promise<SyncFileEntry[]> {
  const previousByPath = new Map(previous.map((entry) => [entry.path, entry]))
  const batches = vault.scanAll
    ? await vault.scanAll({ include: isVisibleEntry })
    : await scanWithList(vault)
  const entries = batches
    .flatMap((batch) => batch.entries)
    .filter(isVisibleEntry)
    .map((entry): SyncFileEntry => {
      const cached = previousByPath.get(entry.path)
      const known = knownContent.get(entry.path)
      const contentHash =
        entry.kind === 'file' && known?.size === entry.stat.size
          ? known.hash
          : entry.kind === 'file' &&
              cached?.kind === 'file' &&
              sameSourceIdentity(cached, entry)
            ? cached.contentHash
            : undefined
      return {
        path: entry.path,
        name: entry.name,
        kind: entry.kind,
        mtime: entry.stat.mtime,
        size: entry.stat.size,
        ...(entry.stat.sourceRevision
          ? { sourceRevision: entry.stat.sourceRevision }
          : {}),
        ...(contentHash ? { contentHash } : {}),
      }
    })

  await mapLimit(
    entries.filter((entry) => entry.kind === 'file' && !entry.contentHash),
    HASH_CONCURRENCY,
    async (entry) => {
      entry.contentHash = await readStableHash(vault, entry)
    },
  )
  return entries.sort((left, right) => left.path.localeCompare(right.path))
}

async function scanWithList(vault: SyncFileStore): Promise<VaultDirectoryBatch[]> {
  const batches: VaultDirectoryBatch[] = []
  let directories = ['']
  while (directories.length > 0) {
    const nextDirectories: string[] = []
    const listed = await mapLimit(
      directories,
      SCAN_CONCURRENCY,
      async (dir) => {
        const entries = (await vault.list(dir)).filter(isVisibleEntry)
        const scanned = await mapLimit(
          entries,
          SCAN_CONCURRENCY,
          async (entry): Promise<ScannedVaultEntry | null> => {
            const stat = await vault.stat(entry.path)
            if (!stat) return null
            if (entry.kind === 'folder') nextDirectories.push(entry.path)
            return { ...entry, stat }
          },
        )
        return {
          dir,
          entries: scanned.filter(
            (entry): entry is ScannedVaultEntry => entry !== null,
          ),
        }
      },
    )
    batches.push(...listed)
    directories = nextDirectories
  }
  return batches
}

function isVisibleEntry(entry: VaultEntry): boolean {
  return entry.path === '.cnote' ||
    entry.path === '.cnote/index' ||
    isSyncFilePath(entry.path)
}

/** User files plus the portable database archive; other .cnote data is local. */
export function isSyncFilePath(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && value !== '.cnote' &&
    (value.startsWith('.cnote/index/') || !value.startsWith('.cnote/')) &&
    !value.split('/').includes('..')
}

function sameSourceIdentity(
  cached: SyncFileEntry,
  current: ScannedVaultEntry,
): boolean {
  if (
    cached.sourceRevision !== undefined ||
    current.stat.sourceRevision !== undefined
  ) {
    return cached.sourceRevision === current.stat.sourceRevision &&
      cached.size === current.stat.size
  }
  return cached.mtime === current.stat.mtime && cached.size === current.stat.size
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

async function readStableHash(
  vault: SyncFileStore,
  entry: SyncFileEntry,
): Promise<string> {
  const content = await vault.readBinary(entry.path)
  const current = await vault.stat(entry.path)
  if (
    current?.kind !== 'file' ||
    current.size !== entry.size ||
    (
      entry.sourceRevision !== undefined ||
      current.sourceRevision !== undefined
        ? entry.sourceRevision !== current.sourceRevision
        : entry.mtime !== current.mtime
    )
  ) {
    throw new Error(`File changed while hashing: ${entry.path}`)
  }
  return hashBytes(content)
}

async function mapLimit<T, R>(
  values: readonly T[],
  limit: number,
  mapper: (value: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(values.length)
  let cursor = 0
  const workers = Array.from(
    { length: Math.min(Math.max(1, limit), values.length) },
    async () => {
      while (cursor < values.length) {
        const index = cursor++
        results[index] = await mapper(values[index])
      }
    },
  )
  await Promise.all(workers)
  return results
}
