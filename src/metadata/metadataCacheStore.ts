import type { Vault } from '../vault/vault.ts'
import { splitPath } from '../vault/vault.ts'

export interface MetadataCacheStore {
  load(): Promise<unknown | null>
  save(snapshot: unknown): Promise<void>
}

async function ensureDir(vault: Vault, dir: string): Promise<void> {
  let current = ''
  for (const segment of splitPath(dir)) {
    current = current === '' ? segment : `${current}/${segment}`
    if (!(await vault.stat(current))) await vault.mkdir(current)
  }
}

/** Metadata owns the cache format; this adapter only persists it through Vault. */
export class VaultMetadataCacheStore implements MetadataCacheStore {
  private vault: Vault
  private path: string

  constructor(vault: Vault, path = '.cnote/cache/metadata.json') {
    this.vault = vault
    this.path = path
  }

  async load(): Promise<unknown | null> {
    try {
      return JSON.parse(await this.vault.read(this.path))
    } catch {
      return null
    }
  }

  async save(snapshot: unknown): Promise<void> {
    const slash = this.path.lastIndexOf('/')
    if (slash >= 0) await ensureDir(this.vault, this.path.slice(0, slash))
    await this.vault.write(this.path, JSON.stringify(snapshot))
  }
}
