import type { Vault } from './vault.ts'
import { splitPath } from './vault.ts'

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
}

async function ensureDir(vault: Vault, dir: string): Promise<void> {
  let current = ''
  for (const segment of splitPath(dir)) {
    current = current === '' ? segment : `${current}/${segment}`
    if (!(await vault.stat(current))) await vault.mkdir(current)
  }
}

/**
 * Persistence only. VaultIndex owns validation and deletes snapshots that do not
 * satisfy its current invariants, so no cache format version is required.
 */
export class VaultIndexCacheStore {
  private readonly vault: Vault
  private readonly path: string

  constructor(
    vault: Vault,
    path = '.cnote/cache/vault-index.json',
  ) {
    this.vault = vault
    this.path = path
  }

  async load(): Promise<unknown | null> {
    let content: string
    try {
      content = await this.vault.read(this.path)
    } catch {
      return null
    }
    try {
      return JSON.parse(content) as unknown
    } catch {
      await this.remove()
      return null
    }
  }

  async save(snapshot: PersistedVaultIndexSnapshot): Promise<void> {
    const slash = this.path.lastIndexOf('/')
    if (slash >= 0) await ensureDir(this.vault, this.path.slice(0, slash))
    await this.vault.write(this.path, JSON.stringify(snapshot))
  }

  async remove(): Promise<void> {
    if (await this.vault.stat(this.path)) await this.vault.remove(this.path)
  }
}
