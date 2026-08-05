import {
  readDeviceSyncBase,
  removeDeviceSyncBase,
  writeDeviceSyncBase,
} from '../cache/deviceCache.ts'
import type { Vault } from '../vault/vault.ts'

interface SyncStateDocument {
  files: Record<string, string>
}

export class SyncStateStore {
  private readonly vaultKey: string
  private readonly targetId: string

  constructor(vault: Vault, targetId: string) {
    this.vaultKey = vault.cacheKey
    this.targetId = targetId
  }

  async load(): Promise<Map<string, string>> {
    const targetKey = await hashText(this.targetId)
    const parsed = await readDeviceSyncBase(this.vaultKey, targetKey)
    try {
      if (!isRecord(parsed) || !isRecord(parsed.files)) throw new Error()
      const entries = Object.entries(parsed.files)
      if (
        entries.some(([key, value]) =>
          !isVisiblePath(key) || !isHash(value))
      ) {
        throw new Error()
      }
      return new Map(entries as Array<[string, string]>)
    } catch {
      if (parsed !== null)
        await removeDeviceSyncBase(this.vaultKey, targetKey)
      return new Map()
    }
  }

  async save(files: ReadonlyMap<string, string>): Promise<void> {
    const document: SyncStateDocument = {
      files: Object.fromEntries([...files].sort(([left], [right]) =>
        left.localeCompare(right))),
    }
    await writeDeviceSyncBase(
      this.vaultKey,
      await hashText(this.targetId),
      document,
    )
  }
}

function isVisiblePath(path: string): boolean {
  return path !== '' &&
    path !== '.cnote' &&
    !path.startsWith('.cnote/') &&
    !path.split('/').includes('..')
}

function isHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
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
