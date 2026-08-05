import type { Vault } from '../vault/vault.ts'
import { joinPath, splitPath } from '../vault/vault.ts'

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

async function ensureDir(vault: Vault, dir: string): Promise<void> {
  let current = ''
  for (const segment of splitPath(dir)) {
    current = current === '' ? segment : `${current}/${segment}`
    if (!(await vault.stat(current))) await vault.mkdir(current)
  }
}

/**
 * Deterministic content-addressed metadata storage.
 *
 * There is intentionally no manifest: every hash lives in
 * `.cnote/cache/metadata/<first-two-hex>.json`. Invalid shards are discarded
 * independently and regenerated from source files by MetadataCache.
 */
export class VaultMetadataCacheStore implements MetadataCacheStore {
  private readonly vault: Vault
  private readonly dir: string
  private readonly legacyManifestPath: string
  private serializedShards = new Map<string, string>()

  constructor(
    vault: Vault,
    dir = '.cnote/cache/metadata',
    legacyManifestPath = '.cnote/cache/metadata.json',
  ) {
    this.vault = vault
    this.dir = dir
    this.legacyManifestPath = legacyManifestPath
  }

  async load<T extends ContentAddressedValue>(
    validate: (value: unknown) => value is T,
  ): Promise<T[]> {
    await this.removeLegacyManifest()
    if (!(await this.vault.stat(this.dir))) return []

    const contents: T[] = []
    const seen = new Set<string>()
    for (const entry of await this.vault.list(this.dir)) {
      if (entry.kind !== 'file') continue
      const match = /^([a-f0-9]{2})\.json$/.exec(entry.name)
      if (!match) {
        await this.vault.remove(entry.path)
        continue
      }
      const prefix = match[1]
      let serialized: string
      let parsed: unknown
      try {
        serialized = await this.vault.read(entry.path)
        parsed = JSON.parse(serialized) as unknown
      } catch {
        await this.vault.remove(entry.path)
        continue
      }
      if (!isRecord(parsed) || !Array.isArray(parsed.contents)) {
        await this.vault.remove(entry.path)
        continue
      }
      const shardHashes = new Set<string>()
      const valid = parsed.contents.every((value) => {
        if (!validate(value) || !value.contentHash.startsWith(prefix))
          return false
        if (seen.has(value.contentHash) || shardHashes.has(value.contentHash))
          return false
        shardHashes.add(value.contentHash)
        return true
      })
      if (!valid) {
        await this.vault.remove(entry.path)
        continue
      }
      for (const value of parsed.contents) {
        const metadata = value as T
        seen.add(metadata.contentHash)
        contents.push(metadata)
      }
      this.serializedShards.set(prefix, serialized)
    }
    return contents
  }

  async save(contents: readonly ContentAddressedValue[]): Promise<void> {
    await this.removeLegacyManifest()
    if (contents.length === 0) {
      if (await this.vault.stat(this.dir)) await this.vault.remove(this.dir)
      this.serializedShards.clear()
      return
    }

    await ensureDir(this.vault, this.dir)
    const groups = groupByHashPrefix(contents)
    for (const [prefix, values] of groups) {
      const serialized = JSON.stringify({
        contents: [...values].sort((left, right) =>
          left.contentHash.localeCompare(right.contentHash)),
      })
      if (this.serializedShards.get(prefix) === serialized) continue
      await this.vault.write(joinPath(this.dir, `${prefix}.json`), serialized)
      this.serializedShards.set(prefix, serialized)
    }

    const active = new Set(groups.keys())
    for (const entry of await this.vault.list(this.dir)) {
      if (entry.kind !== 'file') continue
      const match = /^([a-f0-9]{2})\.json$/.exec(entry.name)
      if (!match || active.has(match[1])) continue
      await this.vault.remove(entry.path)
      this.serializedShards.delete(match[1])
    }
  }

  async remove(): Promise<void> {
    await this.removeLegacyManifest()
    if (await this.vault.stat(this.dir)) await this.vault.remove(this.dir)
    this.serializedShards.clear()
  }

  private async removeLegacyManifest(): Promise<void> {
    if (await this.vault.stat(this.legacyManifestPath))
      await this.vault.remove(this.legacyManifestPath)
  }
}

function groupByHashPrefix(
  contents: readonly ContentAddressedValue[],
): Map<string, ContentAddressedValue[]> {
  const groups = new Map<string, ContentAddressedValue[]>()
  for (const metadata of contents) {
    const prefix = metadata.contentHash.slice(0, 2)
    const group = groups.get(prefix) ?? []
    group.push(metadata)
    groups.set(prefix, group)
  }
  return groups
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
