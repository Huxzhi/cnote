import type { CachedContentMetadata } from '../metadata/metadataCache.ts'
import type { Vault } from '../vault/vault.ts'
import { splitPath } from '../vault/vault.ts'
import {
  hashVaultRecordValue,
  isPortableVaultRecord,
  type PortableVaultRecord,
} from '../vault/VaultRecordStore.ts'

const INDEX_ROOT = '.cnote/index'
const HEAD_PATH = `${INDEX_ROOT}/HEAD.json`
const FORMAT_VERSION = 1
const MAX_DELTAS = 64

export interface PortableFileEntry {
  path: string
  name: string
  kind: 'file' | 'folder'
  mtime: number
  size: number
  sourceRevision?: string
  contentHash?: string
}

export interface PortableMetadataEntry extends CachedContentMetadata {
  path: string
}

export type PortableChange<T = PortableVaultRecord> =
  | { type: 'set'; path: string; value: T }
  | { type: 'remove'; path: string }

interface CheckpointDocument {
  version: number
  kind: 'checkpoint'
  generation: number
  records: PortableVaultRecord[]
}

interface DeltaDocument {
  version: number
  kind: 'delta'
  generation: number
  parent: string
  changes: PortableChange[]
}

export interface PortableIndexHead {
  version: number
  generation: number
  head: string
  checkpoint: string
  deltas: string[]
}

export interface PortableIndexSnapshot {
  head: PortableIndexHead
  headHash: string
  records: PortableVaultRecord[]
  files: PortableFileEntry[]
  metadata: PortableMetadataEntry[]
}

interface InitialHeadState {
  headHash: string | null
  generation: number
  replaceExisting: boolean
}

/**
 * Portable path -> record index. Checkpoints and deltas are immutable and
 * content-addressed; HEAD.json is the only mutable publication point.
 */
export class PortableIndexStore {
  private readonly vault: Vault
  private readonly root: string

  constructor(vault: Vault, root = INDEX_ROOT) {
    this.vault = vault
    this.root = root
  }

  async load(): Promise<PortableIndexSnapshot | null> {
    let serializedHead: string
    try {
      serializedHead = await this.vault.read(`${this.root}/HEAD.json`)
    } catch {
      return null
    }
    try {
      const head = parseHead(JSON.parse(serializedHead) as unknown)
      if (!head) return null
      const records = await this.loadChain(head)
      return snapshotOf(head, await hashText(serializedHead), records)
    } catch {
      return null
    }
  }

  /** Publishes a complete file + metadata snapshot. */
  async publishSnapshot(
    files: readonly PortableFileEntry[],
    metadata: readonly PortableMetadataEntry[],
  ): Promise<PortableIndexSnapshot> {
    return this.withPublicationLock(async () =>
      this.publishSnapshotUnlocked(await combineRecords(files, metadata)))
  }

  private async publishSnapshotUnlocked(
    records: readonly PortableVaultRecord[],
  ): Promise<PortableIndexSnapshot> {
    const normalized = [...records].sort(comparePath)
    for (let attempt = 0; attempt < 4; attempt++) {
      const previous = await this.load()
      if (previous && equalEntries(previous.records, normalized)) return previous
      const changes = diffEntries(previous?.records ?? [], normalized)
      try {
        const initialHead = previous
          ? undefined
          : await this.readInitialHeadState()
        return await this.commitPublication(
          previous,
          normalized,
          changes,
          initialHead,
        )
      } catch (error) {
        if (!(error instanceof HeadChangedError) || attempt === 3) throw error
      }
    }
    throw new Error('Portable index publish retry exhausted')
  }

  /**
   * Writes a delta directly from the IndexedDB outbox. If HEAD advanced since
   * the last import, its checkpoint + deltas are loaded first and local changes
   * are replayed on top of that new base.
   */
  async publishDelta(
    changes: readonly PortableChange[],
    completeRecords: readonly PortableVaultRecord[],
  ): Promise<PortableIndexSnapshot> {
    return this.withPublicationLock(async () => {
      for (let attempt = 0; attempt < 4; attempt++) {
        const previous = await this.load()
        if (!previous) {
          try {
            const initialHead = await this.readInitialHeadState()
            return await this.commitPublication(
              null,
              [...completeRecords].sort(comparePath),
              [],
              initialHead,
            )
          } catch (error) {
            if (error instanceof HeadChangedError && attempt < 3) continue
            throw error
          }
        }
        const values = new Map(previous.records.map((record) => [record.path, record]))
        const effective: PortableChange[] = []
        for (const change of changes) {
          if (change.type === 'remove') {
            if (values.delete(change.path)) effective.push(change)
            continue
          }
          if (!isPortableVaultRecord(change.value) || change.value.path !== change.path)
            throw new Error(`Invalid portable record change: ${change.path}`)
          if (JSON.stringify(values.get(change.path)) === JSON.stringify(change.value))
            continue
          values.set(change.path, change.value)
          effective.push(change)
        }
        if (effective.length === 0) return previous
        try {
          return await this.commitPublication(
            previous,
            [...values.values()].sort(comparePath),
            effective.sort(comparePath),
          )
        } catch (error) {
          if (error instanceof HeadChangedError && attempt < 3) continue
          throw error
        }
      }
      throw new Error('Portable index publish retry exhausted')
    })
  }

  private async loadChain(head: PortableIndexHead): Promise<PortableVaultRecord[]> {
    const checkpoint = await this.readDocument<CheckpointDocument>(
      'checkpoints',
      head.checkpoint,
    )
    if (
      checkpoint.version !== FORMAT_VERSION ||
      checkpoint.kind !== 'checkpoint' ||
      !Number.isInteger(checkpoint.generation) ||
      !Array.isArray(checkpoint.records) ||
      !checkpoint.records.every(isPortableVaultRecord)
    ) throw new Error('Invalid portable checkpoint')

    const values = new Map(checkpoint.records.map((record) => [record.path, record]))
    let parent = head.checkpoint
    let generation = checkpoint.generation
    for (const hash of head.deltas) {
      const delta = await this.readDocument<DeltaDocument>('deltas', hash)
      if (
        delta.version !== FORMAT_VERSION ||
        delta.kind !== 'delta' ||
        delta.parent !== parent ||
        !Number.isInteger(delta.generation) ||
        delta.generation <= generation ||
        !Array.isArray(delta.changes) ||
        !delta.changes.every(isChange)
      ) throw new Error('Invalid portable delta chain')
      applyChanges(values, delta.changes)
      parent = hash
      generation = delta.generation
    }
    if (parent !== head.head || generation !== head.generation)
      throw new Error('Broken portable index chain')
    return [...values.values()].sort(comparePath)
  }

  private async commitPublication(
    previous: PortableIndexSnapshot | null,
    records: PortableVaultRecord[],
    changes: PortableChange[],
    initialHead?: InitialHeadState,
  ): Promise<PortableIndexSnapshot> {
    const generation =
      (previous?.head.generation ?? initialHead?.generation ?? 0) + 1
    await this.ensureDirectories()
    const shouldCheckpoint = !previous ||
      previous.head.deltas.length >= MAX_DELTAS ||
      changes.length > Math.max(32, Math.ceil(records.length * 0.3))

    let head: PortableIndexHead
    if (shouldCheckpoint) {
      const checkpoint: CheckpointDocument = {
        version: FORMAT_VERSION,
        kind: 'checkpoint',
        generation,
        records,
      }
      const hash = await this.writeDocument('checkpoints', checkpoint)
      head = {
        version: FORMAT_VERSION,
        generation,
        head: hash,
        checkpoint: hash,
        deltas: [],
      }
    } else {
      const delta: DeltaDocument = {
        version: FORMAT_VERSION,
        kind: 'delta',
        generation,
        parent: previous.head.head,
        changes,
      }
      const hash = await this.writeDocument('deltas', delta)
      head = {
        version: FORMAT_VERSION,
        generation,
        head: hash,
        checkpoint: previous.head.checkpoint,
        deltas: [...previous.head.deltas, hash],
      }
    }
    const serializedHead = JSON.stringify(head)
    await this.assertHeadUnchanged(previous, initialHead)
    await this.vault.write(`${this.root}/HEAD.json`, serializedHead)
    const headHash = await hashText(serializedHead)
    if (!previous && initialHead?.replaceExisting)
      await this.pruneUnreferencedDocuments(head, headHash).catch(() => {})
    return snapshotOf(head, headHash, records)
  }

  private async writeDocument(dir: string, document: object): Promise<string> {
    const serialized = JSON.stringify(document)
    const hash = await hashText(serialized)
    const path = `${this.root}/${dir}/${hash}.json`
    if (await this.vault.stat(path)) {
      if ((await this.vault.read(path)) !== serialized)
        throw new Error(`Portable index hash collision at ${path}`)
      return hash
    }
    await this.vault.write(path, serialized)
    return hash
  }

  private async readDocument<T>(dir: string, hash: string): Promise<T> {
    if (!isHash(hash)) throw new Error('Invalid document hash')
    const serialized = await this.vault.read(`${this.root}/${dir}/${hash}.json`)
    if ((await hashText(serialized)) !== hash)
      throw new Error('Portable index checksum mismatch')
    return JSON.parse(serialized) as T
  }

  private async ensureDirectories(): Promise<void> {
    for (const dir of [
      this.root,
      `${this.root}/checkpoints`,
      `${this.root}/deltas`,
    ]) await ensureDir(this.vault, dir)
  }

  private async assertHeadUnchanged(
    previous: PortableIndexSnapshot | null,
    initialHead?: InitialHeadState,
  ): Promise<void> {
    let serialized: string | null = null
    try {
      serialized = await this.vault.read(`${this.root}/HEAD.json`)
    } catch {
      // Missing is the expected initial state.
    }
    if (!previous) {
      const currentHash = serialized === null ? null : await hashText(serialized)
      if (currentHash !== (initialHead?.headHash ?? null))
        throw new HeadChangedError()
      return
    }
    if (serialized === null || await hashText(serialized) !== previous.headHash)
      throw new HeadChangedError()
  }

  /**
   * During development, any existing HEAD that cannot be loaded as the current
   * format is treated as a reset boundary and replaced by a fresh checkpoint.
   */
  private async readInitialHeadState(): Promise<InitialHeadState> {
    let serialized: string
    try {
      serialized = await this.vault.read(`${this.root}/HEAD.json`)
    } catch {
      return { headHash: null, generation: 0, replaceExisting: false }
    }
    let value: unknown
    try {
      value = JSON.parse(serialized) as unknown
    } catch {
      return {
        headHash: await hashText(serialized),
        generation: 0,
        replaceExisting: true,
      }
    }
    const current = parseHead(value)
    if (current) {
      try {
        await this.loadChain(current)
      } catch {
        return {
          headHash: await hashText(serialized),
          generation: 0,
          replaceExisting: true,
        }
      }
      throw new HeadChangedError()
    }
    return {
      headHash: await hashText(serialized),
      generation: 0,
      replaceExisting: true,
    }
  }

  private async pruneUnreferencedDocuments(
    head: PortableIndexHead,
    expectedHeadHash: string,
  ): Promise<void> {
    const currentHead = await this.vault.read(`${this.root}/HEAD.json`)
    if (await hashText(currentHead) !== expectedHeadHash) return
    await this.removeUnreferencedDocuments(
      'checkpoints',
      new Set([`${head.checkpoint}.json`]),
    )
    await this.removeUnreferencedDocuments(
      'deltas',
      new Set(head.deltas.map((hash) => `${hash}.json`)),
    )
  }

  private async removeUnreferencedDocuments(
    dir: 'checkpoints' | 'deltas',
    retainedNames: ReadonlySet<string>,
  ): Promise<void> {
    const path = `${this.root}/${dir}`
    if (!(await this.vault.stat(path))) return
    for (const entry of await this.vault.list(path)) {
      if (!retainedNames.has(entry.name)) await this.vault.remove(entry.path)
    }
  }

  private withPublicationLock<T>(run: () => Promise<T>): Promise<T> {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
    if (!locks) return run()
    return locks.request(
      `cnote-portable-index:${this.vault.cacheKey}:${this.root}`,
      run,
    )
  }
}

class HeadChangedError extends Error {}

async function combineRecords(
  files: readonly PortableFileEntry[],
  metadata: readonly PortableMetadataEntry[],
): Promise<PortableVaultRecord[]> {
  const metadataByPath = new Map(metadata.map((value) => [value.path, value]))
  const records: PortableVaultRecord[] = []
  for (const file of files) {
    const cached = metadataByPath.get(file.path)
    const draft = {
      ...file,
      ...(cached && cached.contentHash === file.contentHash
        ? { metadata: {
            frontmatter: cached.frontmatter,
            aliases: cached.aliases,
            links: cached.links,
            tags: cached.tags,
            lists: cached.lists,
          } }
        : {}),
    }
    // recordHash describes only the path/file state. Metadata is joined from a
    // separate asynchronous store and must not change the path record identity.
    records.push({
      ...draft,
      recordHash: await hashVaultRecordValue(file),
    })
  }
  return records.sort(comparePath)
}

function snapshotOf(
  head: PortableIndexHead,
  headHash: string,
  records: PortableVaultRecord[],
): PortableIndexSnapshot {
  return {
    head,
    headHash,
    records,
    files: records.map(({ metadata: _metadata, recordHash: _recordHash, ...file }) => file),
    metadata: records
      .filter((record) => record.contentHash && record.metadata)
      .map((record) => ({
        path: record.path,
        contentHash: record.contentHash!,
        ...record.metadata!,
      })),
  }
}

async function ensureDir(vault: Vault, dir: string): Promise<void> {
  let current = ''
  for (const segment of splitPath(dir)) {
    current = current ? `${current}/${segment}` : segment
    if (!(await vault.stat(current))) await vault.mkdir(current)
  }
}

function diffEntries(
  previous: readonly PortableVaultRecord[],
  next: readonly PortableVaultRecord[],
): PortableChange[] {
  const before = new Map(previous.map((entry) => [entry.path, entry]))
  const after = new Map(next.map((entry) => [entry.path, entry]))
  const changes: PortableChange[] = []
  for (const [path, value] of after) {
    if (JSON.stringify(before.get(path)) !== JSON.stringify(value))
      changes.push({ type: 'set', path, value })
  }
  for (const path of before.keys())
    if (!after.has(path)) changes.push({ type: 'remove', path })
  return changes.sort(comparePath)
}

function applyChanges(
  values: Map<string, PortableVaultRecord>,
  changes: readonly PortableChange[],
): void {
  for (const change of changes) {
    if (change.type === 'remove') values.delete(change.path)
    else values.set(change.path, change.value)
  }
}

function equalEntries<T>(left: readonly T[], right: readonly T[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function comparePath<T extends { path: string }>(left: T, right: T): number {
  return left.path.localeCompare(right.path)
}

function isChange(value: unknown): value is PortableChange {
  if (!isRecord(value) || typeof value.path !== 'string') return false
  if (value.type === 'remove') return true
  return value.type === 'set' &&
    isPortableVaultRecord(value.value) &&
    value.value.path === value.path
}

function parseHead(value: unknown): PortableIndexHead | null {
  if (
    !isRecord(value) ||
    value.version !== FORMAT_VERSION ||
    !Number.isInteger(value.generation) ||
    !isHash(value.head) ||
    !isHash(value.checkpoint) ||
    !Array.isArray(value.deltas) ||
    !value.deltas.every(isHash)
  ) return null
  return {
    version: FORMAT_VERSION,
    generation: value.generation as number,
    head: value.head,
    checkpoint: value.checkpoint,
    deltas: value.deltas,
  }
}

function isHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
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

export { HEAD_PATH }
export type { PortableVaultRecord }
