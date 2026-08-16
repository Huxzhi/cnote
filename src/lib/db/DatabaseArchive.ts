import {
  IncrementalArchive,
  type ArchiveDatabaseAdapter,
  type ArchiveDocumentInput,
  type ArchiveDocumentOutput,
  type ArchiveEntry,
  type ArchivePendingChange,
  type IncrementalArchiveSnapshot,
} from './IncrementalArchive.ts'
import type {
  CachedContentMetadata,
  MetadataCache,
} from '../../metadata/metadataCache.ts'
import type { VaultIndex } from '../../vault/index/VaultIndex.ts'
import type { Vault } from '../../vault/vault.ts'
import {
  getPathEntryStore,
  isVaultPathRecord,
  type PathEntryStore,
  type VaultPathRecord,
} from './PathEntryStore.ts'

const ARCHIVE_ROOT = '.cnote/index/database'
const ARCHIVED_COLLECTIONS = new Set(['path', 'metadata'])

export interface DatabaseArchiveResult {
  generation: number
  headHash: string
}

/**
 * Vault-specific configuration for the generic entry archive. It owns the
 * Cnote path/metadata field mapping and the IndexedDB-backed record adapter.
 */
export class DatabaseArchive {
  private readonly vault: Vault
  private readonly vaultIndex: VaultIndex
  private readonly metadataCache: MetadataCache
  private readonly records: PathEntryStore
  private readonly archive: IncrementalArchive

  constructor(vault: Vault, vaultIndex: VaultIndex, metadata: MetadataCache) {
    this.vault = vault
    this.vaultIndex = vaultIndex
    this.metadataCache = metadata
    this.records = getPathEntryStore(vault.cacheKey)
    this.archive = new IncrementalArchive(
      new VaultIndexedDbAdapter(this.records, metadata),
      {
        validateEntry: isVaultArchiveEntry,
      },
    )
  }

  async exportDatabase(): Promise<DatabaseArchiveResult> {
    await this.metadataCache.flush()
    await this.vaultIndex.flush()
    return this.withArchiveLock(async () => {
      for (let attempt = 0; attempt < 4; attempt++) {
        const input = await this.readDocuments()
        const output = await this.archive.prepareExport(input)
        if (!(await this.publishDocuments(output))) continue
        await this.archive.acknowledgeExport(output.token)
        return resultOf(output.snapshot)
      }
      throw new Error('Database archive HEAD changed repeatedly during export')
    })
  }

  async importDatabase(): Promise<DatabaseArchiveResult | null> {
    const input = await this.readDocuments()
    if (input) {
      const snapshot = await this.archive.importDocuments(input)
      return resultOf(snapshot)
    }
    return null
  }

  private async readDocuments(): Promise<ArchiveDocumentInput | null> {
    const headPath = `${ARCHIVE_ROOT}/HEAD.json`
    if (!(await this.vault.stat(headPath))) return null
    const head = await this.vault.read(headPath)
    const references = this.archive.inspectHead(head)
    return {
      head,
      checkpoint: await this.vault.read(
        `${ARCHIVE_ROOT}/checkpoints/${references.checkpoint}.json`,
      ),
      deltas: await Promise.all(references.deltas.map((hash) =>
        this.vault.read(`${ARCHIVE_ROOT}/deltas/${hash}.json`)
      )),
    }
  }

  private async publishDocuments(
    output: ArchiveDocumentOutput,
  ): Promise<boolean> {
    await this.ensureArchiveDirectories()
    if (output.checkpoint)
      await this.writeImmutable('checkpoints', output.checkpoint)
    if (output.delta) await this.writeImmutable('deltas', output.delta)

    const headPath = `${ARCHIVE_ROOT}/HEAD.json`
    const current = await this.vault.stat(headPath)
      ? await hashText(await this.vault.read(headPath))
      : null
    if (current !== output.expectedHeadHash) return false
    if (current !== output.head.hash)
      await this.vault.write(headPath, output.head.content)
    return true
  }

  private async writeImmutable(
    directory: 'checkpoints' | 'deltas',
    document: { hash: string; content: string },
  ): Promise<void> {
    const path = `${ARCHIVE_ROOT}/${directory}/${document.hash}.json`
    if (await this.vault.stat(path)) {
      if (await this.vault.read(path) !== document.content)
        throw new Error(`Database archive hash collision at ${path}`)
      return
    }
    await this.vault.write(path, document.content)
  }

  private async ensureArchiveDirectories(): Promise<void> {
    for (const path of [
      '.cnote',
      '.cnote/index',
      ARCHIVE_ROOT,
      `${ARCHIVE_ROOT}/checkpoints`,
      `${ARCHIVE_ROOT}/deltas`,
    ]) {
      if (!(await this.vault.stat(path))) await this.vault.mkdir(path)
    }
  }

  private withArchiveLock<T>(run: () => Promise<T>): Promise<T> {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
    return locks
      ? locks.request(`database-archive:${this.vault.cacheKey}`, run)
      : run()
  }
}

class VaultIndexedDbAdapter implements ArchiveDatabaseAdapter {
  private readonly records: PathEntryStore
  private readonly metadata: MetadataCache

  constructor(records: PathEntryStore, metadata: MetadataCache) {
    this.records = records
    this.metadata = metadata
  }

  async capture() {
    const recordSnapshot = await this.records.load()
    const pathEntries: ArchiveEntry[] = recordSnapshot.records.map(
      (value) => ({
        collection: 'path',
        key: value.path,
        value,
      }),
    )
    const metadataByHash = currentMetadata(this.metadata)
    const metadataEntries: ArchiveEntry[] = [...metadataByHash].map(
      ([contentHash, value]) => ({
        collection: 'metadata',
        key: contentHash,
        value,
      }),
    )
    return {
      entries: [...pathEntries, ...metadataEntries],
      pending: (await this.records.pending()).filter((change) =>
        ARCHIVED_COLLECTIONS.has(change.collection)
      ),
    }
  }

  async importSnapshot(
    entries: readonly ArchiveEntry[],
    headHash: string,
  ): Promise<void> {
    const paths: VaultPathRecord[] = []
    const importedMetadata = new Map<string, CachedContentMetadata>()
    for (const entry of entries) {
      if (entry.collection === 'path')
        paths.push(entry.value as VaultPathRecord)
      else if (entry.collection === 'metadata')
        importedMetadata.set(
          entry.key,
          entry.value as CachedContentMetadata,
        )
    }

    // Local metadata revisions have the same crash-safety semantics as paths:
    // replay their current values over the imported base before confirming it.
    const localMetadata = currentMetadata(this.metadata)
    for (const pending of await this.records.pending()) {
      if (pending.collection !== 'metadata') continue
      if (pending.operation === 'remove') importedMetadata.delete(pending.key)
      else {
        const local = localMetadata.get(pending.key)
        if (local) importedMetadata.set(pending.key, local)
      }
    }
    await this.metadata.mergeContentMetadata([...importedMetadata.values()])
    await this.records.mergeSnapshot(paths, headHash)
  }

  acknowledge(
    changes: readonly ArchivePendingChange[],
    headHash: string,
  ): Promise<void> {
    return this.records.acknowledgePublished(changes, headHash)
  }
}

function currentMetadata(
  metadata: MetadataCache,
): Map<string, CachedContentMetadata> {
  const values = new Map<string, CachedContentMetadata>()
  for (const entry of metadata.getMarkdownFiles()) {
    values.set(entry.contentHash, {
      contentHash: entry.contentHash,
      frontmatter: entry.frontmatter,
      aliases: entry.aliases,
      links: entry.links,
      tags: entry.tags,
      lists: entry.lists,
    })
  }
  return values
}

function isVaultArchiveEntry(entry: ArchiveEntry): boolean {
  if (entry.collection === 'path')
    return isVaultPathRecord(entry.value) &&
      entry.value.path === entry.key &&
      !('metadata' in entry.value)
  return entry.collection === 'metadata' &&
    isContentMetadata(entry.value) &&
    entry.value.contentHash === entry.key
}

function isContentMetadata(value: unknown): value is CachedContentMetadata {
  if (!isRecord(value)) return false
  return typeof value.contentHash === 'string' &&
    /^[a-f0-9]{64}$/.test(value.contentHash) &&
    isRecord(value.frontmatter) &&
    Array.isArray(value.aliases) &&
    Array.isArray(value.links) &&
    Array.isArray(value.tags) &&
    Array.isArray(value.lists)
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function resultOf(
  snapshot: IncrementalArchiveSnapshot,
): DatabaseArchiveResult {
  return {
    generation: snapshot.head.generation,
    headHash: snapshot.headHash,
  }
}

async function hashText(content: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(content),
  )
  return [...new Uint8Array(digest)]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')
}
