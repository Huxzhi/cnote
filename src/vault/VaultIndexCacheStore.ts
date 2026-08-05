import {
  readDeviceVaultIndex,
  removeDeviceVaultIndex,
  writeDeviceVaultIndex,
} from '../cache/deviceCache.ts'

export interface PersistedVaultIndexEntry {
  name: string
  path: string
  kind: 'file' | 'folder'
  mtime: number
  size: number
  sourceRevision?: string
  contentHash?: string
}

export interface PersistedVaultIndexSnapshot {
  entries: PersistedVaultIndexEntry[]
  /** Portable HEAD observed when this device snapshot was last verified. */
  portableHeadHash?: string
}

/**
 * Device-local persistence only. VaultIndex owns validation and removes invalid
 * records, so the cached value does not carry an application data version.
 */
export class VaultIndexCacheStore {
  private readonly vaultKey: string

  constructor(vaultKey: string) {
    this.vaultKey = vaultKey
  }

  async load(): Promise<unknown | null> {
    return readDeviceVaultIndex(this.vaultKey)
  }

  async save(snapshot: PersistedVaultIndexSnapshot): Promise<void> {
    await writeDeviceVaultIndex(this.vaultKey, snapshot)
  }

  async remove(): Promise<void> {
    await removeDeviceVaultIndex(this.vaultKey)
  }
}
