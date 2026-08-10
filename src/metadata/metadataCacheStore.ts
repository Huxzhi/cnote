import {
  readDeviceMetadata,
  removeDeviceMetadata,
  replaceDeviceMetadata,
} from '../cache/deviceCache.ts'

interface ContentAddressedValue {
  contentHash: string
}

export interface MetadataCacheStore {
  load<T extends ContentAddressedValue>(
    validate: (value: unknown) => value is T,
  ): Promise<T[]>
  save(contents: readonly ContentAddressedValue[]): Promise<void>
  remove(): Promise<void>
}

/**
 * Metadata is asynchronous and physically separate from path records. Values
 * are addressed by contentHash and are joined to paths only during export.
 */
export class IndexedDbMetadataCacheStore implements MetadataCacheStore {
  private readonly vaultKey: string

  constructor(vaultKey: string) {
    this.vaultKey = vaultKey
  }

  async load<T extends ContentAddressedValue>(
    validate: (value: unknown) => value is T,
  ): Promise<T[]> {
    const values = await readDeviceMetadata(this.vaultKey)
    const valid = values.filter(validate)
    if (valid.length !== values.length)
      await replaceDeviceMetadata(this.vaultKey, valid)
    return valid
  }

  async save(contents: readonly ContentAddressedValue[]): Promise<void> {
    await replaceDeviceMetadata(this.vaultKey, contents)
  }

  async remove(): Promise<void> {
    await removeDeviceMetadata(this.vaultKey)
  }
}
