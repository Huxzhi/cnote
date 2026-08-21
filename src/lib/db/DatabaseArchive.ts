import {
  ArchiveBaseMismatchError,
  type ArchiveDocumentInput,
  type ArchiveDocumentOutput,
  ArchiveFormatError,
  IncrementalArchive,
  type IncrementalArchiveConfig,
  type IncrementalArchiveSnapshot,
} from './IncrementalArchive.ts'
import type { ArchiveMapDatabase } from './MapDatabase.ts'

export interface DatabaseArchiveResult {
  generation: number
  headHash: string
}

/** Content-addressed object storage; Vault placement is implemented elsewhere. */
export interface ArchiveDocumentStore {
  readHead(): Promise<string | null>
  readCheckpoint(hash: string): Promise<string>
  readDelta(hash: string): Promise<string>
  publish(output: ArchiveDocumentOutput): Promise<boolean>
  clear(): Promise<void>
  withLock<T>(run: () => Promise<T>): Promise<T>
}

/**
 * Coordinates a generic named-Map database with a content-addressed document
 * store. It has no VaultIndex or MetadataCache dependency.
 */
export class DatabaseArchive {
  private readonly store: ArchiveDocumentStore
  private readonly database: ArchiveMapDatabase
  private readonly archive: IncrementalArchive

  constructor(
    store: ArchiveDocumentStore,
    database: ArchiveMapDatabase,
    config: IncrementalArchiveConfig = {},
  ) {
    this.store = store
    this.database = database
    this.archive = new IncrementalArchive(database, config)
  }

  /** Clears invalid disposable data, then imports the current archive if present. */
  async initialize(): Promise<DatabaseArchiveResult | null> {
    await this.database.initialize()
    const head = await this.store.readHead()
    if (!head) return null
    try {
      const remote = await this.archive.inspectBase(head)
      const local = await this.database.readBase()
      if (local && equalBase(local, remote)) {
        return { generation: remote.generation, headHash: remote.headHash }
      }
      const snapshot = await this.archive.importDocuments(
        await this.readDocuments(head),
      )
      return resultOf(snapshot)
    } catch (error) {
      if (!(error instanceof ArchiveFormatError)) throw error
      await this.database.clear()
      await this.store.clear()
      return null
    }
  }

  async exportDatabase(): Promise<DatabaseArchiveResult> {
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
            await this.database.clear()
            throw new Error(
              'Invalid database archive was cleared; rebuild before exporting',
              { cause: error },
            )
          }
          throw error
        }
        if (!(await this.store.publish(output))) continue
        await this.archive.acknowledgeExport(output.token)
        return resultOf(output.snapshot)
      }
      throw new Error('Database archive HEAD changed repeatedly during export')
    })
  }

  async importDatabase(): Promise<DatabaseArchiveResult | null> {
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
        await this.database.clear()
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
): DatabaseArchiveResult {
  return {
    generation: snapshot.head.generation,
    headHash: snapshot.headHash,
  }
}

function equalBase(
  left: { headHash: string; tipHash: string; checkpointHash: string; generation: number },
  right: { headHash: string; tipHash: string; checkpointHash: string; generation: number },
): boolean {
  return left.headHash === right.headHash &&
    left.tipHash === right.tipHash &&
    left.checkpointHash === right.checkpointHash &&
    left.generation === right.generation
}
