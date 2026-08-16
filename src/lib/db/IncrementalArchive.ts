export interface ArchiveEntry<T = unknown> {
  collection: string
  key: string
  value: T
}

export interface ArchivePendingChange {
  collection: string
  key: string
  operation: 'set' | 'remove'
  localRevision: number
}

export interface ArchiveCapture {
  entries: ArchiveEntry[]
  pending: ArchivePendingChange[]
}

/** IndexedDB integration used by the archive engine. */
export interface ArchiveDatabaseAdapter {
  capture(): Promise<ArchiveCapture>
  importSnapshot(entries: readonly ArchiveEntry[], headHash: string): Promise<void>
  acknowledge(
    changes: readonly ArchivePendingChange[],
    headHash: string,
  ): Promise<void>
}

export interface IncrementalArchiveConfig {
  formatVersion?: number
  maxDeltas?: number
  checkpointChangeRatio?: number
  validateEntry?: (entry: ArchiveEntry) => boolean
}

export interface IncrementalArchiveHead {
  version: number
  generation: number
  head: string
  checkpoint: string
  deltas: string[]
}

export interface IncrementalArchiveSnapshot {
  head: IncrementalArchiveHead
  headHash: string
  entries: ArchiveEntry[]
}

/** Serialized documents read by Vault from any backing file system. */
export interface ArchiveDocumentInput {
  head: string
  checkpoint: string
  deltas: string[]
}

export interface ArchiveDocumentReference {
  hash: string
  content: string
}

export interface ArchiveDocumentReferences {
  checkpoint: string
  deltas: string[]
}

export interface ArchiveExportToken {
  changes: ArchivePendingChange[]
  headHash: string
}

/** Serialized documents for Vault to persist before publishing HEAD. */
export interface ArchiveDocumentOutput {
  expectedHeadHash: string | null
  head: ArchiveDocumentReference
  checkpoint?: ArchiveDocumentReference
  delta?: ArchiveDocumentReference
  token: ArchiveExportToken
  snapshot: IncrementalArchiveSnapshot
}

type ArchiveChange =
  | { type: 'set'; collection: string; key: string; value: unknown }
  | { type: 'remove'; collection: string; key: string }

interface CheckpointDocument {
  version: number
  kind: 'checkpoint'
  generation: number
  entries: ArchiveEntry[]
}

interface DeltaDocument {
  version: number
  kind: 'delta'
  generation: number
  parent: string
  changes: ArchiveChange[]
}

/**
 * Generic IndexedDB-entry archive codec. It only accepts and returns serialized
 * HEAD/checkpoint/delta documents; file placement belongs to the caller.
 */
export class IncrementalArchive {
  private readonly database: ArchiveDatabaseAdapter
  private readonly version: number
  private readonly maxDeltas: number
  private readonly checkpointChangeRatio: number
  private readonly validateDomainEntry: (entry: ArchiveEntry) => boolean

  constructor(
    database: ArchiveDatabaseAdapter,
    config: IncrementalArchiveConfig = {},
  ) {
    this.database = database
    this.version = config.formatVersion ?? 1
    this.maxDeltas = config.maxDeltas ?? 64
    this.checkpointChangeRatio = config.checkpointChangeRatio ?? 0.3
    this.validateDomainEntry = config.validateEntry ?? (() => true)
  }

  /** Parses HEAD so Vault can locate the remaining documents. */
  inspectHead(serializedHead: string): ArchiveDocumentReferences {
    const head = parseHead(parseJson(serializedHead, 'HEAD'), this.version)
    return { checkpoint: head.checkpoint, deltas: [...head.deltas] }
  }

  async loadDocuments(
    input: ArchiveDocumentInput,
  ): Promise<IncrementalArchiveSnapshot> {
    const head = parseHead(parseJson(input.head, 'HEAD'), this.version)
    const headHash = await hashText(input.head)
    const entries = await this.loadChain(head, input)
    return { head, headHash, entries }
  }

  async importDocuments(
    input: ArchiveDocumentInput,
  ): Promise<IncrementalArchiveSnapshot> {
    const snapshot = await this.loadDocuments(input)
    await this.database.importSnapshot(snapshot.entries, snapshot.headHash)
    return snapshot
  }

  /**
   * Builds immutable data documents plus the HEAD publication document. The
   * returned token must only be acknowledged after Vault has published HEAD.
   */
  async prepareExport(
    input: ArchiveDocumentInput | null,
  ): Promise<ArchiveDocumentOutput> {
    return this.prepare(input, false)
  }

  async prepareCheckpoint(
    input: ArchiveDocumentInput | null,
  ): Promise<ArchiveDocumentOutput> {
    return this.prepare(input, true)
  }

  acknowledgeExport(token: ArchiveExportToken): Promise<void> {
    return this.database.acknowledge(token.changes, token.headHash)
  }

  private async prepare(
    input: ArchiveDocumentInput | null,
    forceCheckpoint: boolean,
  ): Promise<ArchiveDocumentOutput> {
    const capture = normalizeCapture(
      await this.database.capture(),
      this.validateDomainEntry,
    )
    const previous = input ? await this.loadDocuments(input) : null
    const entriesById = new Map(
      (previous?.entries ?? []).map((entry) => [entryId(entry), entry]),
    )
    const currentById = new Map(
      capture.entries.map((entry) => [entryId(entry), entry]),
    )
    const effective: ArchiveChange[] = []
    for (const pending of capture.pending) {
      const id = entryId(pending)
      if (pending.operation === 'remove') {
        if (entriesById.delete(id)) {
          effective.push({
            type: 'remove',
            collection: pending.collection,
            key: pending.key,
          })
        }
        continue
      }
      const current = currentById.get(id)
      if (!current || equalValue(entriesById.get(id)?.value, current.value))
        continue
      entriesById.set(id, current)
      effective.push({
        type: 'set',
        collection: current.collection,
        key: current.key,
        value: current.value,
      })
    }

    if (previous && effective.length === 0 && !forceCheckpoint) {
      return {
        expectedHeadHash: previous.headHash,
        head: { hash: previous.headHash, content: input!.head },
        token: { changes: capture.pending, headHash: previous.headHash },
        snapshot: previous,
      }
    }

    const entries = previous
      ? sortEntries([...entriesById.values()])
      : capture.entries
    const generation = (previous?.head.generation ?? 0) + 1
    const shouldCheckpoint = forceCheckpoint || !previous ||
      previous.head.deltas.length >= this.maxDeltas ||
      effective.length > Math.max(
        32,
        Math.ceil(entries.length * this.checkpointChangeRatio),
      )

    let head: IncrementalArchiveHead
    let checkpoint: ArchiveDocumentReference | undefined
    let delta: ArchiveDocumentReference | undefined
    if (shouldCheckpoint) {
      checkpoint = await serializeDocument({
        version: this.version,
        kind: 'checkpoint',
        generation,
        entries,
      } satisfies CheckpointDocument)
      head = {
        version: this.version,
        generation,
        head: checkpoint.hash,
        checkpoint: checkpoint.hash,
        deltas: [],
      }
    } else {
      delta = await serializeDocument({
        version: this.version,
        kind: 'delta',
        generation,
        parent: previous.head.head,
        changes: sortChanges(effective),
      } satisfies DeltaDocument)
      head = {
        version: this.version,
        generation,
        head: delta.hash,
        checkpoint: previous.head.checkpoint,
        deltas: [...previous.head.deltas, delta.hash],
      }
    }
    const serializedHead = stableStringify(head)
    const headHash = await hashText(serializedHead)
    const snapshot = { head, headHash, entries }
    return {
      expectedHeadHash: previous?.headHash ?? null,
      head: { hash: headHash, content: serializedHead },
      ...(checkpoint ? { checkpoint } : {}),
      ...(delta ? { delta } : {}),
      token: { changes: capture.pending, headHash },
      snapshot,
    }
  }

  private async loadChain(
    head: IncrementalArchiveHead,
    input: ArchiveDocumentInput,
  ): Promise<ArchiveEntry[]> {
    if (await hashText(input.checkpoint) !== head.checkpoint)
      throw new ArchiveFormatError('Archive checkpoint checksum mismatch')
    const checkpoint = parseJson(
      input.checkpoint,
      'checkpoint',
    ) as CheckpointDocument
    if (
      checkpoint.version !== this.version ||
      checkpoint.kind !== 'checkpoint' ||
      !Number.isInteger(checkpoint.generation) ||
      !Array.isArray(checkpoint.entries)
    ) throw new ArchiveFormatError('Invalid archive checkpoint')

    const entries = new Map<string, ArchiveEntry>()
    for (const entry of checkpoint.entries) {
      if (!isArchiveEntry(entry) || !this.validateDomainEntry(entry))
        throw new ArchiveFormatError('Invalid archive checkpoint entry')
      entries.set(entryId(entry), entry)
    }

    if (input.deltas.length !== head.deltas.length)
      throw new ArchiveFormatError('Incomplete archive delta chain')
    let parent = head.checkpoint
    let generation = checkpoint.generation
    for (let index = 0; index < head.deltas.length; index++) {
      const hash = head.deltas[index]
      const serialized = input.deltas[index]
      if (await hashText(serialized) !== hash)
        throw new ArchiveFormatError('Archive delta checksum mismatch')
      const delta = parseJson(serialized, 'delta') as DeltaDocument
      if (
        delta.version !== this.version ||
        delta.kind !== 'delta' ||
        delta.parent !== parent ||
        !Number.isInteger(delta.generation) ||
        delta.generation <= generation ||
        !Array.isArray(delta.changes)
      ) throw new ArchiveFormatError('Invalid archive delta chain')
      for (const change of delta.changes) {
        if (!isArchiveChange(change))
          throw new ArchiveFormatError('Invalid archive delta change')
        const id = entryId(change)
        if (change.type === 'remove') entries.delete(id)
        else {
          const entry: ArchiveEntry = {
            collection: change.collection,
            key: change.key,
            value: change.value,
          }
          if (!this.validateDomainEntry(entry))
            throw new ArchiveFormatError('Invalid archive delta entry')
          entries.set(id, entry)
        }
      }
      parent = hash
      generation = delta.generation
    }
    if (parent !== head.head || generation !== head.generation)
      throw new ArchiveFormatError('Broken archive chain')
    return sortEntries([...entries.values()])
  }
}

export class ArchiveFormatError extends Error {}

function normalizeCapture(
  capture: ArchiveCapture,
  validate: (entry: ArchiveEntry) => boolean,
): ArchiveCapture {
  const entries = sortEntries(capture.entries)
  const ids = new Set<string>()
  for (const entry of entries) {
    if (!isArchiveEntry(entry) || !validate(entry))
      throw new ArchiveFormatError('Invalid database archive entry')
    const id = entryId(entry)
    if (ids.has(id)) throw new ArchiveFormatError(`Duplicate archive entry: ${id}`)
    ids.add(id)
  }
  const pending = [...capture.pending].sort(compareIdentity)
  for (const change of pending) {
    if (!isPendingChange(change))
      throw new ArchiveFormatError('Invalid database archive change')
  }
  return { entries, pending }
}

function parseHead(value: unknown, version: number): IncrementalArchiveHead {
  if (
    !isRecord(value) ||
    value.version !== version ||
    !Number.isInteger(value.generation) ||
    !isHash(value.head) ||
    !isHash(value.checkpoint) ||
    !Array.isArray(value.deltas) ||
    !value.deltas.every(isHash)
  ) throw new ArchiveFormatError('Invalid archive HEAD')
  return {
    version,
    generation: value.generation as number,
    head: value.head,
    checkpoint: value.checkpoint,
    deltas: value.deltas,
  }
}

function parseJson(content: string, kind: string): unknown {
  try {
    return JSON.parse(content)
  } catch {
    throw new ArchiveFormatError(`Invalid archive ${kind} JSON`)
  }
}

function isArchiveEntry(value: unknown): value is ArchiveEntry {
  return isRecord(value) &&
    typeof value.collection === 'string' && value.collection !== '' &&
    typeof value.key === 'string' && value.key !== '' &&
    'value' in value
}

function isArchiveChange(value: unknown): value is ArchiveChange {
  if (!isRecord(value) ||
    typeof value.collection !== 'string' || value.collection === '' ||
    typeof value.key !== 'string' || value.key === '') return false
  return value.type === 'remove' || (value.type === 'set' && 'value' in value)
}

function isPendingChange(value: unknown): value is ArchivePendingChange {
  return isRecord(value) &&
    typeof value.collection === 'string' && value.collection !== '' &&
    typeof value.key === 'string' && value.key !== '' &&
    (value.operation === 'set' || value.operation === 'remove') &&
    Number.isInteger(value.localRevision) &&
    (value.localRevision as number) > 0
}

function entryId(value: { collection: string; key: string }): string {
  return `${value.collection}\0${value.key}`
}

function sortEntries(values: readonly ArchiveEntry[]): ArchiveEntry[] {
  return [...values].sort(compareIdentity)
}

function sortChanges(values: readonly ArchiveChange[]): ArchiveChange[] {
  return [...values].sort(compareIdentity)
}

function compareIdentity(
  left: { collection: string; key: string },
  right: { collection: string; key: string },
): number {
  return left.collection.localeCompare(right.collection) ||
    left.key.localeCompare(right.key)
}

function equalValue(left: unknown, right: unknown): boolean {
  if (left === undefined || right === undefined) return left === right
  return stableStringify(left) === stableStringify(right)
}

function stableStringify(value: unknown): string {
  const serialized = JSON.stringify(canonicalize(value))
  if (serialized === undefined)
    throw new ArchiveFormatError('Archive values must be JSON serializable')
  return serialized
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => canonicalize(item))
  if (!isRecord(value)) return value
  const result: Record<string, unknown> = {}
  for (const key of Object.keys(value).sort()) {
    if (value[key] !== undefined) result[key] = canonicalize(value[key])
  }
  return result
}

function isHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function serializeDocument(
  document: object,
): Promise<ArchiveDocumentReference> {
  const content = stableStringify(document)
  return { hash: await hashText(content), content }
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
