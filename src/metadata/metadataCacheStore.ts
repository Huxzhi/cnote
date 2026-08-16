import { IndexedEntryDatabase } from '../lib/db/index.ts'

const METADATA_COLLECTION = 'metadata'

interface ContentAddressedValue {
  contentHash: string
}

export interface MetadataCacheStore {
  load<T extends ContentAddressedValue>(
    validate: (value: unknown) => value is T,
  ): Promise<T[]>
  save(
    contents: readonly ContentAddressedValue[],
    options?: { journal?: boolean },
  ): Promise<void>
  remove(): Promise<void>
}

/**
 * Metadata is asynchronous and physically separate from path records. Values
 * are addressed by contentHash and are joined to paths only during export.
 */
export class IndexedDbMetadataCacheStore implements MetadataCacheStore {
  private readonly database: IndexedEntryDatabase

  constructor(vaultKey: string) {
    this.database = new IndexedEntryDatabase(vaultKey)
  }

  async load<T extends ContentAddressedValue>(
    validate: (value: unknown) => value is T,
  ): Promise<T[]> {
    const values = await this.database.read(METADATA_COLLECTION)
    const valid = new Map<string, T>()
    for (const [key, value] of values) {
      if (validate(value) && value.contentHash === key) valid.set(key, value)
    }
    if (valid.size !== values.size)
      await this.database.save(
        METADATA_COLLECTION,
        valid,
        { journal: false },
      )
    return [...valid.values()]
  }

  async save(
    contents: readonly ContentAddressedValue[],
    options: { journal?: boolean } = {},
  ): Promise<void> {
    await this.database.save(
      METADATA_COLLECTION,
      new Map(contents.map((value) => [value.contentHash, value])),
      options,
    )
  }

  async remove(): Promise<void> {
    await this.database.remove(METADATA_COLLECTION)
  }
}
