import type { MetadataIndexCollection } from './index/MetadataIndexState.ts'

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

/** Content-addressed view over MetadataCache's in-memory metadata Map. */
export class MetadataStore implements MetadataCacheStore {
  private readonly collection: MetadataIndexCollection<ContentAddressedValue>

  constructor(collection: MetadataIndexCollection<ContentAddressedValue>) {
    this.collection = collection
  }

  async load<T extends ContentAddressedValue>(
    validate: (value: unknown) => value is T,
  ): Promise<T[]> {
    const values = this.collection.read()
    const valid = new Map<string, T>()
    for (const [key, value] of values) {
      if (validate(value) && value.contentHash === key) valid.set(key, value)
    }
    if (valid.size !== values.size)
      this.collection.replace(valid, { journal: false })
    return [...valid.values()]
  }

  async save(
    contents: readonly ContentAddressedValue[],
    options: { journal?: boolean } = {},
  ): Promise<void> {
    this.collection.replace(
      new Map(contents.map((value) => [value.contentHash, value])),
      options,
    )
  }

  async remove(): Promise<void> {
    this.collection.clear({ journal: false })
  }
}
