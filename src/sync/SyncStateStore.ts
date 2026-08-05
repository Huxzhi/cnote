import type { Vault } from '../vault/vault.ts'
import { splitPath } from '../vault/vault.ts'

interface SyncStateDocument {
  files: Record<string, string>
}

const STATE_ROOT = '.cnote/cache/sync'

export class SyncStateStore {
  private readonly vault: Vault
  private readonly targetId: string

  constructor(vault: Vault, targetId: string) {
    this.vault = vault
    this.targetId = targetId
  }

  async load(): Promise<Map<string, string>> {
    const path = await this.path()
    try {
      const parsed = JSON.parse(await this.vault.read(path)) as unknown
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
      if (await this.vault.stat(path))
        await this.vault.remove(path).catch(() => {})
      return new Map()
    }
  }

  async save(files: ReadonlyMap<string, string>): Promise<void> {
    await ensureDir(this.vault, STATE_ROOT)
    const document: SyncStateDocument = {
      files: Object.fromEntries([...files].sort(([left], [right]) =>
        left.localeCompare(right))),
    }
    await this.vault.write(await this.path(), JSON.stringify(document))
  }

  private async path(): Promise<string> {
    const key = await hashText(this.targetId)
    return `${STATE_ROOT}/${key}.json`
  }
}

async function ensureDir(vault: Vault, dir: string): Promise<void> {
  let current = ''
  for (const segment of splitPath(dir)) {
    current = current ? `${current}/${segment}` : segment
    if (!(await vault.stat(current))) await vault.mkdir(current)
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
