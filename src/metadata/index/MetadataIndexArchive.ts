import type { Vault } from '../../vault/vault.ts'
import {
  ArchiveBaseMismatchError,
  ArchiveFormatError,
  IncrementalIndexArchive,
  type ArchiveDocumentInput,
  type ArchiveDocumentOutput,
  type ArchiveDocumentReference,
  type IncrementalArchiveConfig,
  type IncrementalArchiveSnapshot,
} from './IncrementalIndexArchive.ts'
import type { MetadataIndexState } from './MetadataIndexState.ts'

export interface MetadataIndexArchiveResult {
  generation: number
  headHash: string
}

/** Content-addressed index documents stored in the active Vault. */
interface ArchiveDocumentStore {
  readHead(): Promise<string | null>
  readCheckpoint(hash: string): Promise<string>
  readDelta(hash: string): Promise<string>
  publish(output: ArchiveDocumentOutput): Promise<boolean>
  clear(): Promise<void>
  withLock<T>(run: () => Promise<T>): Promise<T>
}

const ARCHIVE_ROOT = '.cnote/metadataCache'

/** Reads and publishes metadata index documents through the active Vault. */
class VaultMetadataIndexDocuments implements ArchiveDocumentStore {
  private readonly vault: Vault

  constructor(vault: Vault) {
    this.vault = vault
  }

  async readHead(): Promise<string | null> {
    const path = `${ARCHIVE_ROOT}/HEAD.json`
    return (await this.vault.stat(path)) ? this.vault.read(path) : null
  }

  readCheckpoint(hash: string): Promise<string> {
    return this.vault.read(`${ARCHIVE_ROOT}/checkpoints/${hash}.json`)
  }

  readDelta(hash: string): Promise<string> {
    return this.vault.read(`${ARCHIVE_ROOT}/deltas/${hash}.json`)
  }

  async publish(output: ArchiveDocumentOutput): Promise<boolean> {
    await this.ensureDirectories()
    if (output.checkpoint)
      await this.writeImmutable('checkpoints', output.checkpoint)
    if (output.delta) await this.writeImmutable('deltas', output.delta)
    const path = `${ARCHIVE_ROOT}/HEAD.json`
    const current = await this.readHead()
    const currentHash = current === null ? null : await hashText(current)
    if (currentHash !== output.expectedHeadHash) return false
    if (currentHash !== output.head.hash)
      await this.vault.write(path, output.head.content)
    return true
  }

  async clear(): Promise<void> {
    if (await this.vault.stat(ARCHIVE_ROOT))
      await this.vault.remove(ARCHIVE_ROOT)
  }

  withLock<T>(run: () => Promise<T>): Promise<T> {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
    return locks
      ? locks.request(`metadata-index:${this.vault.cacheKey}`, run)
      : run()
  }

  private async writeImmutable(
    directory: 'checkpoints' | 'deltas',
    document: ArchiveDocumentReference,
  ): Promise<void> {
    const path = `${ARCHIVE_ROOT}/${directory}/${document.hash}.json`
    if (await this.vault.stat(path)) {
      if ((await this.vault.read(path)) !== document.content)
        throw new Error(`Metadata index hash collision at ${path}`)
      return
    }
    await this.vault.write(path, document.content)
  }

  private async ensureDirectories(): Promise<void> {
    for (const path of [
      '.cnote',
      ARCHIVE_ROOT,
      `${ARCHIVE_ROOT}/checkpoints`,
      `${ARCHIVE_ROOT}/deltas`,
    ]) {
      if (!(await this.vault.stat(path))) await this.vault.mkdir(path)
    }
  }
}

/** Internal MetadataCache helper for HEAD/checkpoint/delta file operations. */
export class MetadataIndexArchive {
  private readonly store: ArchiveDocumentStore
  private readonly index: MetadataIndexState
  private readonly archive: IncrementalIndexArchive

  constructor(
    vault: Vault,
    index: MetadataIndexState,
    config: IncrementalArchiveConfig = {},
  ) {
    this.store = new VaultMetadataIndexDocuments(vault)
    this.index = index
    this.archive = new IncrementalIndexArchive(index, config)
  }

  /** Loads the current archive into the App index when one is present. */
  async initialize(): Promise<MetadataIndexArchiveResult | null> {
    const head = await this.store.readHead()
    if (!head) return null
    try {
      const remote = await this.archive.inspectBase(head)
      const local = this.index.readBase()
      if (local && equalBase(local, remote)) {
        return { generation: remote.generation, headHash: remote.headHash }
      }
      const snapshot = await this.archive.importDocuments(
        await this.readDocuments(head),
      )
      return resultOf(snapshot)
    } catch (error) {
      if (!(error instanceof ArchiveFormatError)) throw error
      this.index.clear()
      await this.store.clear()
      return null
    }
  }

  async exportIndex(): Promise<MetadataIndexArchiveResult> {
    return this.store.withLock(async () => {
      for (let attempt = 0; attempt < 4; attempt++) {
        const head = await this.store.readHead()
        let output: ArchiveDocumentOutput
        try {
          output = await this.archive.prepareExport(head ? { head } : null)
        } catch (error) {
          if (error instanceof ArchiveBaseMismatchError && head) {
            await this.archive.importDocuments(await this.readDocuments(head))
            continue
          }
          if (error instanceof ArchiveFormatError) {
            await this.store.clear()
            this.index.clear()
            throw new Error(
              'Invalid index archive was cleared; rebuild before exporting',
              { cause: error },
            )
          }
          throw error
        }
        if (!(await this.store.publish(output))) continue
        await this.archive.acknowledgeExport(output.token)
        return resultOf(output.snapshot)
      }
      throw new Error('Index archive HEAD changed repeatedly during export')
    })
  }

  async importIndex(): Promise<MetadataIndexArchiveResult | null> {
    return this.store.withLock(async () => {
      const head = await this.store.readHead()
      if (!head) return null
      try {
        const snapshot = await this.archive.importDocuments(
          await this.readDocuments(head),
        )
        return resultOf(snapshot)
      } catch (error) {
        if (!(error instanceof ArchiveFormatError)) throw error
        this.index.clear()
        await this.store.clear()
        return null
      }
    })
  }

  private async readDocuments(head: string): Promise<ArchiveDocumentInput> {
    const references = this.archive.inspectHead(head)
    return {
      head,
      checkpoint: await this.store.readCheckpoint(references.checkpoint),
      deltas: await Promise.all(
        references.deltas.map((hash) => this.store.readDelta(hash)),
      ),
    }
  }
}

function resultOf(
  snapshot: IncrementalArchiveSnapshot,
): MetadataIndexArchiveResult {
  return {
    generation: snapshot.head.generation,
    headHash: snapshot.headHash,
  }
}

function equalBase(
  left: {
    headHash: string
    tipHash: string
    checkpointHash: string
    generation: number
  },
  right: {
    headHash: string
    tipHash: string
    checkpointHash: string
    generation: number
  },
): boolean {
  return (
    left.headHash === right.headHash &&
    left.tipHash === right.tipHash &&
    left.checkpointHash === right.checkpointHash &&
    left.generation === right.generation
  )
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
