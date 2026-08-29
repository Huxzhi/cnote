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

/** Exact archive version on which the device-local Maps are based. */
export interface ArchiveBaseState {
  headHash: string
  tipHash: string
  checkpointHash: string
  generation: number
}

export interface ArchiveCapture {
  collections: string[]
  entries: ArchiveEntry[]
  pending: ArchivePendingChange[]
  base: ArchiveBaseState | null
  deltaId: string
  lastExportedRevision: number
}

export interface IncrementalArchiveConfig {
  formatVersion?: number
  maxDeltas?: number
  checkpointChangeRatio?: number
  validateEntry?: (entry: ArchiveEntry) => boolean
}

export interface ArchiveCollectionState {
  rootHash: string
  count: number
}

export interface IncrementalArchiveHead {
  version: number
  generation: number
  tipHash: string
  checkpointHash: string
  deltas: ArchiveDeltaReference[]
  collections: Record<string, ArchiveCollectionState>
}

export interface IncrementalArchiveSnapshot {
  head: IncrementalArchiveHead
  headHash: string
  entries: ArchiveEntry[]
}

/** Export only needs HEAD; import also needs all referenced immutable objects. */
export interface ArchiveDocumentInput {
  head: string
  checkpoint?: string
  deltas?: string[]
}

export interface ArchiveDocumentReference {
  hash: string
  content: string
}

export interface ArchiveDeltaDocumentReference extends ArchiveDocumentReference {
  id: string
}

export interface ArchiveDeltaReference {
  id: string
  hash: string
}

export interface ArchiveDocumentReferences {
  checkpoint: string
  deltas: ArchiveDeltaReference[]
}

export interface ArchiveExportToken {
  changes: ArchivePendingChange[]
  base: ArchiveBaseState
  checkpointCreated: boolean
  lastExportedRevision: number
}

/** Checkpoints are immutable; one runtime Delta is replaced before HEAD moves. */
export interface ArchiveDocumentOutput {
  expectedHeadHash: string | null
  head: ArchiveDocumentReference
  checkpoint?: ArchiveDocumentReference
  delta?: ArchiveDeltaDocumentReference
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
  id: string
  generation: number
  parentTipHash: string
  changes: ArchiveChange[]
}

/** Pure content-addressed codec. Callers own Maps, I/O and HEAD publication. */
export function inspectArchiveHead(
  serializedHead: string,
  config: IncrementalArchiveConfig = {},
): ArchiveDocumentReferences {
  const head = parseHead(
    parseJson(serializedHead, 'HEAD'),
    config.formatVersion ?? 3,
  )
  return {
    checkpoint: head.checkpointHash,
    deltas: head.deltas.map((delta) => ({ ...delta })),
  }
}

export async function inspectArchiveBase(
  serializedHead: string,
  config: IncrementalArchiveConfig = {},
): Promise<ArchiveBaseState> {
  const head = parseHead(
    parseJson(serializedHead, 'HEAD'),
    config.formatVersion ?? 3,
  )
  return {
    headHash: await hashText(serializedHead),
    tipHash: head.tipHash,
    checkpointHash: head.checkpointHash,
    generation: head.generation,
  }
}

export async function loadArchiveDocuments(
  input: ArchiveDocumentInput,
  config: IncrementalArchiveConfig = {},
): Promise<IncrementalArchiveSnapshot> {
  const version = config.formatVersion ?? 3
  const validate = config.validateEntry ?? (() => true)
  const head = parseHead(parseJson(input.head, 'HEAD'), version)
  const headHash = await hashText(input.head)
  const entries = await loadChain(head, input, version, validate)
  const collections = await collectionStates(
    entries,
    Object.keys(head.collections),
  )
  if (!equalValue(collections, head.collections))
    throw new ArchiveFormatError('Archive collection root mismatch')
  return { head, headHash, entries }
}

export function prepareArchiveExport(
  capture: ArchiveCapture,
  input: ArchiveDocumentInput | null,
  config: IncrementalArchiveConfig = {},
): Promise<ArchiveDocumentOutput> {
  return prepareArchive(capture, input, config, false)
}

export function prepareArchiveCheckpoint(
  capture: ArchiveCapture,
  input: ArchiveDocumentInput | null,
  config: IncrementalArchiveConfig = {},
): Promise<ArchiveDocumentOutput> {
  return prepareArchive(capture, input, config, true)
}

async function prepareArchive(
  rawCapture: ArchiveCapture,
  input: ArchiveDocumentInput | null,
  config: IncrementalArchiveConfig,
  forceCheckpoint: boolean,
): Promise<ArchiveDocumentOutput> {
    const version = config.formatVersion ?? 3
    const maxDeltas = config.maxDeltas ?? 64
    const checkpointChangeRatio = config.checkpointChangeRatio ?? 0.3
    const capture = normalizeCapture(
      rawCapture,
      config.validateEntry ?? (() => true),
    )
    const previous = input
      ? await readExportBase(input.head, capture.base, version)
      : null
    const currentById = new Map(
      capture.entries.map((entry) => [entryId(entry), entry]),
    )
    const changes: ArchiveChange[] = []
    for (const pending of capture.pending) {
      if (pending.operation === 'remove') {
        changes.push({
          type: 'remove',
          collection: pending.collection,
          key: pending.key,
        })
        continue
      }
      const current = currentById.get(entryId(pending))
      if (!current) continue
      changes.push({
        type: 'set',
        collection: current.collection,
        key: current.key,
        value: current.value,
      })
    }

    const latestDelta = previous?.head.deltas.at(-1)
    const sameRuntimeDelta = latestDelta?.id === capture.deltaId
    const newestLocalRevision = capture.pending.reduce(
      (revision, change) => Math.max(revision, change.localRevision),
      0,
    )
    const hasNewRuntimeChanges =
      newestLocalRevision > capture.lastExportedRevision

    if (
      previous && !forceCheckpoint &&
      (changes.length === 0 || (sameRuntimeDelta && !hasNewRuntimeChanges))
    ) {
      const snapshot = {
        head: previous.head,
        headHash: previous.headHash,
        entries: capture.entries,
      }
      return {
        expectedHeadHash: previous.headHash,
        head: { hash: previous.headHash, content: input!.head },
        token: {
          changes: capture.pending,
          base: baseOf(snapshot),
          checkpointCreated: false,
          lastExportedRevision: newestLocalRevision,
        },
        snapshot,
      }
    }

    const generation = (previous?.head.generation ?? 0) + 1
    const shouldCheckpoint = forceCheckpoint || !previous ||
      previous.head.deltas.length >= maxDeltas ||
      previous.head.deltas.some((delta, index) =>
        delta.id === capture.deltaId && index !== previous.head.deltas.length - 1
      ) ||
      changes.length > Math.max(
        32,
        Math.ceil(capture.entries.length * checkpointChangeRatio),
      )
    let head: IncrementalArchiveHead
    let checkpoint: ArchiveDocumentReference | undefined
    let delta: ArchiveDeltaDocumentReference | undefined
    const collections = await collectionStates(
      capture.entries,
      capture.collections,
    )
    if (shouldCheckpoint) {
      checkpoint = await serializeDocument({
        version,
        kind: 'checkpoint',
        generation,
        entries: capture.entries,
      } satisfies CheckpointDocument)
      head = {
        version,
        generation,
        tipHash: checkpoint.hash,
        checkpointHash: checkpoint.hash,
        deltas: [],
        collections,
      }
    } else {
      const retainedDeltas = sameRuntimeDelta
        ? previous.head.deltas.slice(0, -1)
        : previous.head.deltas
      const parentTipHash = retainedDeltas.at(-1)?.hash ??
        previous.head.checkpointHash
      const serializedDelta = await serializeDocument({
        version,
        kind: 'delta',
        id: capture.deltaId,
        generation,
        parentTipHash,
        changes: sortChanges(changes),
      } satisfies DeltaDocument)
      delta = { ...serializedDelta, id: capture.deltaId }
      head = {
        version,
        generation,
        tipHash: delta.hash,
        checkpointHash: previous.head.checkpointHash,
        deltas: [...retainedDeltas, { id: delta.id, hash: delta.hash }],
        collections,
      }
    }
    const serializedHead = stableStringify(head)
    const headHash = await hashText(serializedHead)
    const snapshot = { head, headHash, entries: capture.entries }
    return {
      expectedHeadHash: previous?.headHash ?? null,
      head: { hash: headHash, content: serializedHead },
      ...(checkpoint ? { checkpoint } : {}),
      ...(delta ? { delta } : {}),
      token: {
        changes: capture.pending,
        base: baseOf(snapshot),
        checkpointCreated: shouldCheckpoint,
        lastExportedRevision: newestLocalRevision,
      },
      snapshot,
    }
}

async function readExportBase(
  serializedHead: string,
  localBase: ArchiveBaseState | null,
  version: number,
): Promise<{ head: IncrementalArchiveHead; headHash: string }> {
    const head = parseHead(parseJson(serializedHead, 'HEAD'), version)
    const headHash = await hashText(serializedHead)
    if (
      !localBase ||
      localBase.headHash !== headHash ||
      localBase.tipHash !== head.tipHash ||
      localBase.checkpointHash !== head.checkpointHash ||
      localBase.generation !== head.generation
    ) throw new ArchiveBaseMismatchError()
    return { head, headHash }
}

async function loadChain(
  head: IncrementalArchiveHead,
  input: ArchiveDocumentInput,
  version: number,
  validate: (entry: ArchiveEntry) => boolean,
): Promise<ArchiveEntry[]> {
    if (typeof input.checkpoint !== 'string' || !Array.isArray(input.deltas))
      throw new ArchiveFormatError('Incomplete archive documents')
    if (await hashText(input.checkpoint) !== head.checkpointHash)
      throw new ArchiveFormatError('Archive checkpoint checksum mismatch')
    const checkpoint = parseJson(
      input.checkpoint,
      'checkpoint',
    ) as CheckpointDocument
    if (
      checkpoint.version !== version ||
      checkpoint.kind !== 'checkpoint' ||
      !Number.isInteger(checkpoint.generation) ||
      !Array.isArray(checkpoint.entries)
    ) throw new ArchiveFormatError('Invalid archive checkpoint')

    const entries = new Map<string, ArchiveEntry>()
    for (const entry of checkpoint.entries) {
      if (!isArchiveEntry(entry) || !validate(entry))
        throw new ArchiveFormatError('Invalid archive checkpoint entry')
      entries.set(entryId(entry), entry)
    }
    if (input.deltas.length !== head.deltas.length)
      throw new ArchiveFormatError('Incomplete archive delta chain')
    let parent = head.checkpointHash
    let generation = checkpoint.generation
    for (let index = 0; index < head.deltas.length; index++) {
      const reference = head.deltas[index]
      const hash = reference.hash
      const serialized = input.deltas[index]
      if (await hashText(serialized) !== hash)
        throw new ArchiveFormatError('Archive delta checksum mismatch')
      const delta = parseJson(serialized, 'delta') as DeltaDocument
      if (
        delta.version !== version ||
        delta.kind !== 'delta' ||
        delta.id !== reference.id ||
        delta.parentTipHash !== parent ||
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
          if (!validate(entry))
            throw new ArchiveFormatError('Invalid archive delta entry')
          entries.set(id, entry)
        }
      }
      parent = hash
      generation = delta.generation
    }
    if (parent !== head.tipHash || generation !== head.generation)
      throw new ArchiveFormatError('Broken archive chain')
    return sortEntries([...entries.values()])
}

export class ArchiveFormatError extends Error {}
export class ArchiveBaseMismatchError extends Error {}

function baseOf(
  snapshot: Pick<IncrementalArchiveSnapshot, 'head' | 'headHash'>,
): ArchiveBaseState {
  return {
    headHash: snapshot.headHash,
    tipHash: snapshot.head.tipHash,
    checkpointHash: snapshot.head.checkpointHash,
    generation: snapshot.head.generation,
  }
}

function normalizeCapture(
  capture: ArchiveCapture,
  validate: (entry: ArchiveEntry) => boolean,
): ArchiveCapture {
  const entries = sortEntries(capture.entries)
  const ids = new Set<string>()
  for (const entry of entries) {
    if (!isArchiveEntry(entry) || !validate(entry))
      throw new ArchiveFormatError('Invalid cache archive entry')
    const id = entryId(entry)
    if (ids.has(id)) throw new ArchiveFormatError(`Duplicate archive entry: ${id}`)
    ids.add(id)
  }
  const pending = [...capture.pending].sort(compareIdentity)
  for (const change of pending) {
    if (!isPendingChange(change))
      throw new ArchiveFormatError('Invalid cache archive change')
  }
  if (capture.base && !isArchiveBaseState(capture.base))
    throw new ArchiveFormatError('Invalid cache archive state')
  if (!isUuid(capture.deltaId))
    throw new ArchiveFormatError('Invalid archive delta id')
  if (
    !Number.isInteger(capture.lastExportedRevision) ||
    capture.lastExportedRevision < 0
  ) throw new ArchiveFormatError('Invalid exported changelog revision')
  const collections = [...new Set(capture.collections)].sort()
  if (
    collections.length !== capture.collections.length ||
    collections.some((name) => !name)
  ) throw new ArchiveFormatError('Invalid cache archive collections')
  const known = new Set(collections)
  if (
    entries.some((entry) => !known.has(entry.collection)) ||
    pending.some((change) => !known.has(change.collection))
  ) throw new ArchiveFormatError('Archive entry uses an unknown collection')
  return {
    collections,
    entries,
    pending,
    base: capture.base,
    deltaId: capture.deltaId,
    lastExportedRevision: capture.lastExportedRevision,
  }
}

function parseHead(value: unknown, version: number): IncrementalArchiveHead {
  if (
    !isRecord(value) ||
    value.version !== version ||
    !Number.isInteger(value.generation) ||
    !isHash(value.tipHash) ||
    !isHash(value.checkpointHash) ||
    !Array.isArray(value.deltas) ||
    !value.deltas.every(isDeltaReference) ||
    !isCollectionStates(value.collections)
  ) throw new ArchiveFormatError('Invalid archive HEAD')
  return {
    version,
    generation: value.generation as number,
    tipHash: value.tipHash,
    checkpointHash: value.checkpointHash,
    deltas: value.deltas,
    collections: value.collections,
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

export function isArchiveBaseState(value: unknown): value is ArchiveBaseState {
  return isRecord(value) &&
    isHash(value.headHash) &&
    isHash(value.tipHash) &&
    isHash(value.checkpointHash) &&
    Number.isInteger(value.generation) &&
    (value.generation as number) > 0
}

function isCollectionStates(
  value: unknown,
): value is Record<string, ArchiveCollectionState> {
  return isRecord(value) && Object.entries(value).every(([name, state]) =>
    name !== '' && isRecord(state) && isHash(state.rootHash) &&
    Number.isInteger(state.count) && (state.count as number) >= 0
  )
}

async function collectionStates(
  entries: readonly ArchiveEntry[],
  collectionNames: readonly string[],
): Promise<Record<string, ArchiveCollectionState>> {
  const grouped = new Map<string, ArchiveEntry[]>(
    collectionNames.map((name) => [name, []]),
  )
  for (const entry of entries) {
    const values = grouped.get(entry.collection) ?? []
    values.push(entry)
    grouped.set(entry.collection, values)
  }
  const result: Record<string, ArchiveCollectionState> = {}
  for (const name of [...grouped.keys()].sort()) {
    const values = sortEntries(grouped.get(name)!)
    result[name] = {
      rootHash: await hashText(stableStringify(values)),
      count: values.length,
    }
  }
  return result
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

function isUuid(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(value)
}

function isDeltaReference(value: unknown): value is ArchiveDeltaReference {
  return isRecord(value) && isUuid(value.id) && isHash(value.hash)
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
