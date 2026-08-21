import {
  acknowledgeDeviceDatabase,
  captureDeviceDatabase,
  clearDeviceDatabase,
  mergeDeviceDatabase,
  readDeviceVaultState,
  replaceDeviceEntries,
} from './IndexedDb.ts'
import {
  type ArchiveBaseState,
  type ArchiveCapture,
  type ArchiveDatabaseAdapter,
  type ArchiveEntry,
  type ArchivePendingChange,
  ArchiveFormatError,
  isArchiveBaseState,
} from './IncrementalArchive.ts'

export interface MapCollectionDefinition<T> {
  validate(key: string, value: unknown): value is T
}

export type MapDatabaseDefinitions<Schema extends object> = {
  [Name in keyof Schema]: MapCollectionDefinition<Schema[Name]>
}

export interface ArchiveMapDatabase extends ArchiveDatabaseAdapter {
  initialize(): Promise<void>
  readBase(): Promise<ArchiveBaseState | null>
  clear(): Promise<void>
}

/**
 * Namespace-isolated database of named Maps. Collection values are domain
 * agnostic to the archive engine; validators are supplied by the composition
 * root. Invalid disposable cache data is cleared instead of migrated.
 */
export class MapDatabase<Schema extends object = Record<string, unknown>>
  implements ArchiveMapDatabase {
  readonly namespace: string
  private readonly definitions: MapDatabaseDefinitions<Schema>
  private readonly names: string[]

  constructor(
    namespace: string,
    definitions: MapDatabaseDefinitions<Schema>,
  ) {
    if (!namespace) throw new Error('Database namespace must not be empty')
    this.namespace = namespace
    this.definitions = definitions
    this.names = Object.keys(definitions).sort()
    if (this.names.length === 0)
      throw new Error('Map database must contain at least one collection')
  }

  async initialize(): Promise<void> {
    const captured = await captureDeviceDatabase(this.namespace, this.names)
    if (!this.isValidCapture(captured)) await this.clear()
  }

  async readBase(): Promise<ArchiveBaseState | null> {
    const state = await readDeviceVaultState(this.namespace)
    if (state === null) return null
    if (isArchiveBaseState(state)) return state
    await this.clear()
    return null
  }

  async read<Name extends keyof Schema & string>(
    name: Name,
  ): Promise<Map<string, Schema[Name]>> {
    this.requireCollection(name)
    const captured = await captureDeviceDatabase(this.namespace, [name])
    const values = captured.collections.get(name) ?? new Map()
    const definition = this.definitions[name]
    if (
      [...values].some(([key, value]) => !definition.validate(key, value))
    ) {
      await this.clear()
      return new Map()
    }
    return new Map(values as Map<string, Schema[Name]>)
  }

  async replace<Name extends keyof Schema & string>(
    name: Name,
    values: ReadonlyMap<string, Schema[Name]>,
    options: { journal?: boolean } = {},
  ): Promise<void> {
    this.requireCollection(name)
    const definition = this.definitions[name]
    for (const [key, value] of values) {
      if (!definition.validate(key, value))
        throw new Error(`Invalid database value: ${name}/${key}`)
    }
    await replaceDeviceEntries(this.namespace, name, values, options)
  }

  async capture(): Promise<ArchiveCapture> {
    const captured = await captureDeviceDatabase(this.namespace, this.names)
    if (!this.isValidCapture(captured)) {
      await this.clear()
      throw new InvalidMapDatabaseError(this.namespace)
    }
    const entries: ArchiveEntry[] = []
    for (const [collection, values] of captured.collections) {
      for (const [key, value] of values)
        entries.push({ collection, key, value })
    }
    return {
      collections: [...this.names],
      entries,
      pending: captured.changes,
      base: captured.state === null
        ? null
        : captured.state as ArchiveBaseState,
    }
  }

  async importSnapshot(
    entries: readonly ArchiveEntry[],
    base: ArchiveBaseState,
  ): Promise<void> {
    await this.initialize()
    const imported = new Map(
      this.names.map((name) => [name, new Map<string, unknown>()]),
    )
    for (const entry of entries) {
      const definition = this.definition(entry.collection)
      if (!definition?.validate(entry.key, entry.value)) {
        await this.clear()
        throw new ArchiveFormatError(
          `Invalid archive entry: ${entry.collection}/${entry.key}`,
        )
      }
      const values = imported.get(entry.collection)!
      if (values.has(entry.key)) {
        await this.clear()
        throw new ArchiveFormatError(
          `Duplicate archive entry: ${entry.collection}/${entry.key}`,
        )
      }
      values.set(entry.key, entry.value)
    }
    await mergeDeviceDatabase(this.namespace, imported, base)
  }

  acknowledge(
    changes: readonly ArchivePendingChange[],
    base: ArchiveBaseState,
  ): Promise<void> {
    return acknowledgeDeviceDatabase(this.namespace, changes, base)
  }

  clear(): Promise<void> {
    return clearDeviceDatabase(this.namespace, this.names)
  }

  private isValidCapture(captured: {
    valid: boolean
    collections: Map<string, Map<string, unknown>>
    changes: ArchivePendingChange[]
    state: unknown | null
  }): boolean {
    if (!captured.valid) return false
    if (captured.state !== null && !isArchiveBaseState(captured.state))
      return false
    for (const [collection, values] of captured.collections) {
      const definition = this.definition(collection)
      if (!definition) return false
      for (const [key, value] of values) {
        if (!definition.validate(key, value)) return false
      }
    }
    return captured.changes.every((change) =>
      this.definition(change.collection) !== null
    )
  }

  private requireCollection(name: string): void {
    if (!this.definition(name))
      throw new Error(`Unknown database collection: ${name}`)
  }

  private definition(name: string): MapCollectionDefinition<unknown> | null {
    return (this.definitions as Record<string, MapCollectionDefinition<unknown>>)[name]
      ?? null
  }
}

export class InvalidMapDatabaseError extends Error {
  constructor(namespace: string) {
    super(`Invalid disposable Map database was cleared: ${namespace}`)
  }
}
