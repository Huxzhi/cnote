import {
  type ArchiveBaseState,
  type ArchiveCapture,
  type IncrementalIndexStateAdapter,
  type ArchiveEntry,
  type ArchivePendingChange,
  ArchiveFormatError,
} from './IncrementalIndexArchive.ts'

export interface MetadataIndexCollectionDefinition<T> {
  validate(key: string, value: unknown): value is T
}

export type MetadataIndexDefinitions<Schema extends object> = {
  [Name in keyof Schema]: MetadataIndexCollectionDefinition<Schema[Name]>
}

export interface MetadataIndexWriteOptions {
  journal?: boolean
}

/** A typed view over one runtime index collection. */
export interface MetadataIndexCollection<T> {
  readonly name: string
  read(): Map<string, T>
  replace(
    values: ReadonlyMap<string, T>,
    options?: MetadataIndexWriteOptions,
  ): void
  clear(options?: MetadataIndexWriteOptions): void
}

interface PendingRecord extends ArchivePendingChange {}

/**
 * App-owned runtime index. The Maps, export journal and archive base live only
 * for the lifetime of the App; .cnote/metadataCache is the persistence and
 * synchronization format.
 */
export class MetadataIndexState<Schema extends object = Record<string, unknown>>
  implements IncrementalIndexStateAdapter {
  private readonly definitions: MetadataIndexDefinitions<Schema>
  private readonly names: string[]
  private readonly collections = new Map<string, Map<string, unknown>>()
  private readonly pending = new Map<string, PendingRecord>()
  private base: ArchiveBaseState | null = null
  private nextRevision = 1

  constructor(definitions: MetadataIndexDefinitions<Schema>) {
    this.definitions = definitions
    this.names = Object.keys(definitions).sort()
    if (this.names.length === 0)
      throw new Error('Metadata index must contain at least one collection')
    for (const name of this.names) this.collections.set(name, new Map())
  }

  collection<Name extends keyof Schema & string>(
    name: Name,
  ): MetadataIndexCollection<Schema[Name]> {
    this.requireCollection(name)
    return {
      name,
      read: () => this.read(name),
      replace: (values, options) => this.replace(name, values, options),
      clear: (options) => this.replace(name, new Map(), options),
    }
  }

  read<Name extends keyof Schema & string>(
    name: Name,
  ): Map<string, Schema[Name]> {
    this.requireCollection(name)
    return new Map(
      this.collections.get(name) as Map<string, Schema[Name]>,
    )
  }

  replace<Name extends keyof Schema & string>(
    name: Name,
    values: ReadonlyMap<string, Schema[Name]>,
    options: MetadataIndexWriteOptions = {},
  ): void {
    const definition = this.requireCollection(name)
    for (const [key, value] of values) {
      if (!definition.validate(key, value))
        throw new Error(`Invalid index value: ${name}/${key}`)
    }
    const current = this.collections.get(name)!
    if (options.journal !== false) {
      for (const key of current.keys()) {
        if (!values.has(key)) this.record(name, key, 'remove')
      }
      for (const [key, value] of values) {
        if (!equalValue(current.get(key), value))
          this.record(name, key, 'set')
      }
    }
    current.clear()
    for (const [key, value] of values) current.set(key, value)
  }

  capture(): Promise<ArchiveCapture> {
    const entries: ArchiveEntry[] = []
    for (const name of this.names) {
      for (const [key, value] of this.collections.get(name)!)
        entries.push({ collection: name, key, value })
    }
    return Promise.resolve({
      collections: [...this.names],
      entries,
      pending: [...this.pending.values()],
      base: this.base ? { ...this.base } : null,
    })
  }

  importSnapshot(
    entries: readonly ArchiveEntry[],
    base: ArchiveBaseState,
  ): Promise<void> {
    const imported = new Map(
      this.names.map((name) => [name, new Map<string, unknown>()]),
    )
    for (const entry of entries) {
      const definition = this.definition(entry.collection)
      if (!definition?.validate(entry.key, entry.value))
        throw new ArchiveFormatError(
          `Invalid archive entry: ${entry.collection}/${entry.key}`,
        )
      const values = imported.get(entry.collection)!
      if (values.has(entry.key))
        throw new ArchiveFormatError(
          `Duplicate archive entry: ${entry.collection}/${entry.key}`,
        )
      values.set(entry.key, entry.value)
    }

    // A pull can occur while this App has unexported edits. Imported data
    // becomes the new base, then the coalesced local journal is replayed on top.
    for (const change of this.pending.values()) {
      const target = imported.get(change.collection)!
      const local = this.collections.get(change.collection)!
      if (change.operation === 'remove') target.delete(change.key)
      else if (local.has(change.key)) target.set(change.key, local.get(change.key))
    }
    for (const name of this.names) {
      const target = this.collections.get(name)!
      target.clear()
      for (const [key, value] of imported.get(name)!) target.set(key, value)
    }
    this.base = { ...base }
    return Promise.resolve()
  }

  acknowledge(
    changes: readonly ArchivePendingChange[],
    base: ArchiveBaseState,
  ): Promise<void> {
    for (const change of changes) {
      const id = changeId(change.collection, change.key)
      if (this.pending.get(id)?.localRevision === change.localRevision)
        this.pending.delete(id)
    }
    this.base = { ...base }
    return Promise.resolve()
  }

  readBase(): ArchiveBaseState | null {
    return this.base ? { ...this.base } : null
  }

  clear(): void {
    for (const values of this.collections.values()) values.clear()
    this.pending.clear()
    this.base = null
    this.nextRevision = 1
  }

  private record(
    collection: string,
    key: string,
    operation: PendingRecord['operation'],
  ): void {
    this.pending.set(changeId(collection, key), {
      collection,
      key,
      operation,
      localRevision: this.nextRevision++,
    })
  }

  private requireCollection(
    name: string,
  ): MetadataIndexCollectionDefinition<unknown> {
    const definition = this.definition(name)
    if (!definition) throw new Error(`Unknown index collection: ${name}`)
    return definition
  }

  private definition(
    name: string,
  ): MetadataIndexCollectionDefinition<unknown> | null {
    return (this.definitions as Record<
      string,
      MetadataIndexCollectionDefinition<unknown>
    >)[name] ?? null
  }
}

function changeId(collection: string, key: string): string {
  return `${collection}\0${key}`
}

function equalValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (typeof left !== typeof right || left === null || right === null)
    return false
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => equalValue(value, right[index]))
  }
  if (typeof left !== 'object' || typeof right !== 'object') return false
  const leftRecord = left as Record<string, unknown>
  const rightRecord = right as Record<string, unknown>
  const leftKeys = Object.keys(leftRecord).sort()
  const rightKeys = Object.keys(rightRecord).sort()
  return leftKeys.length === rightKeys.length &&
    leftKeys.every((key, index) =>
      key === rightKeys[index] && equalValue(leftRecord[key], rightRecord[key]))
}
