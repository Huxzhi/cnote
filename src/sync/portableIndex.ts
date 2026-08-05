import type { CachedContentMetadata } from '../metadata/metadataCache.ts'
import type { Vault } from '../vault/vault.ts'
import { splitPath } from '../vault/vault.ts'

const INDEX_ROOT = '.cnote/index'
const HEAD_PATH = `${INDEX_ROOT}/HEAD.json`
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

export type PortableChange<T> =
  | { type: 'set'; path: string; value: T }
  | { type: 'remove'; path: string }

interface CheckpointDocument<T> {
  kind: 'checkpoint'
  generation: number
  entries: T[]
}

interface DeltaDocument<T> {
  kind: 'delta'
  generation: number
  parent: string
  changes: PortableChange<T>[]
}

interface DocumentChain {
  head: string
  checkpoint: string
  deltas: string[]
}

export interface PortableIndexHead {
  generation: number
  files: DocumentChain
  metadata: DocumentChain & { basedOnFileHead: string }
}

export interface PortableIndexSnapshot {
  head: PortableIndexHead
  headHash: string
  files: PortableFileEntry[]
  metadata: PortableMetadataEntry[]
}

/**
 * Portable, rebuildable bootstrap index. Documents are immutable and addressed
 * by SHA-256; HEAD is the only mutable publication point.
 */
export class PortableIndexStore {
  private readonly vault: Vault
  private readonly root: string

  constructor(
    vault: Vault,
    root = INDEX_ROOT,
  ) {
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
      const files = await this.loadChain<PortableFileEntry>(
        'files',
        head.files,
        isPortableFileEntry,
      )
      const metadata = await this.loadChain<PortableMetadataEntry>(
        'metadata',
        head.metadata,
        isPortableMetadataEntry,
      )
      if (head.metadata.basedOnFileHead !== head.files.head) return null
      return {
        head,
        headHash: await hashText(serializedHead),
        files,
        metadata,
      }
    } catch {
      return null
    }
  }

  async publish(
    files: readonly PortableFileEntry[],
    metadata: readonly PortableMetadataEntry[],
  ): Promise<PortableIndexSnapshot> {
    const normalizedFiles = [...files].sort(comparePath)
    const normalizedMetadata = [...metadata].sort(comparePath)
    const previous = await this.load()
    if (
      previous &&
      equalEntries(previous.files, normalizedFiles) &&
      equalEntries(previous.metadata, normalizedMetadata)
    ) {
      return previous
    }

    const generation = (previous?.head.generation ?? 0) + 1
    await this.ensureDirectories()

    const filesChain = await this.updateChain(
      'files',
      previous?.head.files,
      previous?.files ?? [],
      normalizedFiles,
      generation,
    )
    const metadataChain = await this.updateChain(
      'metadata',
      previous?.head.metadata,
      previous?.metadata ?? [],
      normalizedMetadata,
      generation,
    )
    const head: PortableIndexHead = {
      generation,
      files: filesChain,
      metadata: {
        ...metadataChain,
        basedOnFileHead: filesChain.head,
      },
    }
    const serializedHead = JSON.stringify(head)
    await this.vault.write(`${this.root}/HEAD.json`, serializedHead)
    return {
      head,
      headHash: await hashText(serializedHead),
      files: normalizedFiles,
      metadata: normalizedMetadata,
    }
  }

  private async loadChain<T extends { path: string }>(
    name: 'files' | 'metadata',
    chain: DocumentChain,
    validate: (value: unknown) => value is T,
  ): Promise<T[]> {
    const checkpoint = await this.readDocument<CheckpointDocument<T>>(
      `${name}/checkpoints`,
      chain.checkpoint,
    )
    if (
      checkpoint.kind !== 'checkpoint' ||
      !Array.isArray(checkpoint.entries) ||
      !checkpoint.entries.every(validate)
    ) {
      throw new Error(`Invalid ${name} checkpoint`)
    }
    const values = new Map(
      checkpoint.entries.map((entry) => [pathOf(entry), entry]),
    )
    let parent = chain.checkpoint
    for (const hash of chain.deltas) {
      const delta = await this.readDocument<DeltaDocument<T>>(
        `${name}/deltas`,
        hash,
      )
      if (
        delta.kind !== 'delta' ||
        delta.parent !== parent ||
        !Array.isArray(delta.changes) ||
        !delta.changes.every((change) => isChange(change, validate))
      ) {
        throw new Error(`Invalid ${name} delta`)
      }
      applyChanges(values, delta.changes)
      parent = hash
    }
    if (parent !== chain.head) throw new Error(`Broken ${name} chain`)
    return [...values.values()].sort(comparePath)
  }

  private async updateChain<T extends { path: string }>(
    name: 'files' | 'metadata',
    previousChain: DocumentChain | undefined,
    previousEntries: readonly T[],
    nextEntries: readonly T[],
    generation: number,
  ): Promise<DocumentChain> {
    const changes = diffEntries(previousEntries, nextEntries)
    if (previousChain && changes.length === 0) return previousChain
    const shouldCheckpoint =
      !previousChain ||
      previousChain.deltas.length >= MAX_DELTAS ||
      changes.length > Math.max(32, Math.ceil(nextEntries.length * 0.3))
    if (shouldCheckpoint) {
      const checkpoint: CheckpointDocument<T> = {
        kind: 'checkpoint',
        generation,
        entries: [...nextEntries],
      }
      const hash = await this.writeDocument(
        `${name}/checkpoints`,
        checkpoint,
      )
      return { head: hash, checkpoint: hash, deltas: [] }
    }
    const delta: DeltaDocument<T> = {
      kind: 'delta',
      generation,
      parent: previousChain.head,
      changes,
    }
    const hash = await this.writeDocument(`${name}/deltas`, delta)
    return {
      head: hash,
      checkpoint: previousChain.checkpoint,
      deltas: [...previousChain.deltas, hash],
    }
  }

  private async writeDocument(
    dir: string,
    document: object,
  ): Promise<string> {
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
    const serialized = await this.vault.read(
      `${this.root}/${dir}/${hash}.json`,
    )
    if ((await hashText(serialized)) !== hash)
      throw new Error('Portable index checksum mismatch')
    return JSON.parse(serialized) as T
  }

  private async ensureDirectories(): Promise<void> {
    for (const dir of [
      this.root,
      `${this.root}/files`,
      `${this.root}/files/checkpoints`,
      `${this.root}/files/deltas`,
      `${this.root}/metadata`,
      `${this.root}/metadata/checkpoints`,
      `${this.root}/metadata/deltas`,
    ]) {
      await ensureDir(this.vault, dir)
    }
  }
}

async function ensureDir(vault: Vault, dir: string): Promise<void> {
  let current = ''
  for (const segment of splitPath(dir)) {
    current = current ? `${current}/${segment}` : segment
    if (!(await vault.stat(current))) await vault.mkdir(current)
  }
}

function diffEntries<T extends { path: string }>(
  previous: readonly T[],
  next: readonly T[],
): PortableChange<T>[] {
  const before = new Map(previous.map((entry) => [entry.path, entry]))
  const after = new Map(next.map((entry) => [entry.path, entry]))
  const changes: PortableChange<T>[] = []
  for (const [path, value] of after) {
    if (JSON.stringify(before.get(path)) !== JSON.stringify(value))
      changes.push({ type: 'set', path, value })
  }
  for (const path of before.keys()) {
    if (!after.has(path)) changes.push({ type: 'remove', path })
  }
  return changes.sort((left, right) => left.path.localeCompare(right.path))
}

function applyChanges<T>(
  values: Map<string, T>,
  changes: readonly PortableChange<T>[],
): void {
  for (const change of changes) {
    if (change.type === 'remove') values.delete(change.path)
    else values.set(change.path, change.value)
  }
}

function equalEntries<T>(left: readonly T[], right: readonly T[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function pathOf(value: unknown): string {
  return (value as { path: string }).path
}

function comparePath<T extends { path: string }>(left: T, right: T): number {
  return left.path.localeCompare(right.path)
}

function isChange<T>(
  value: unknown,
  validate: (entry: unknown) => entry is T,
): value is PortableChange<T> {
  if (!isRecord(value) || typeof value.path !== 'string') return false
  if (value.type === 'remove') return true
  return value.type === 'set' && validate(value.value)
}

function isPortableFileEntry(value: unknown): value is PortableFileEntry {
  return (
    isRecord(value) &&
    typeof value.path === 'string' &&
    typeof value.name === 'string' &&
    (value.kind === 'file' || value.kind === 'folder') &&
    typeof value.mtime === 'number' &&
    typeof value.size === 'number' &&
    (value.sourceRevision === undefined ||
      typeof value.sourceRevision === 'string') &&
    (value.contentHash === undefined || isHash(value.contentHash))
  )
}

function isPortableMetadataEntry(
  value: unknown,
): value is PortableMetadataEntry {
  return (
    isRecord(value) &&
    typeof value.path === 'string' &&
    isHash(value.contentHash) &&
    isRecord(value.frontmatter) &&
    Array.isArray(value.aliases) &&
    Array.isArray(value.links) &&
    Array.isArray(value.tags) &&
    Array.isArray(value.lists)
  )
}

function parseHead(value: unknown): PortableIndexHead | null {
  if (!isRecord(value) || !Number.isInteger(value.generation)) return null
  const files = parseChain(value.files)
  const metadata = parseChain(value.metadata)
  if (
    !files ||
    !metadata ||
    !isRecord(value.metadata) ||
    !isHash(value.metadata.basedOnFileHead)
  ) {
    return null
  }
  return {
    generation: value.generation as number,
    files,
    metadata: {
      ...metadata,
      basedOnFileHead: value.metadata.basedOnFileHead,
    },
  }
}

function parseChain(value: unknown): DocumentChain | null {
  if (
    !isRecord(value) ||
    !isHash(value.head) ||
    !isHash(value.checkpoint) ||
    !Array.isArray(value.deltas) ||
    !value.deltas.every(isHash)
  ) {
    return null
  }
  return {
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
