import type {
  ArchiveDocumentOutput,
  ArchiveDocumentReference,
} from '../../lib/db/IncrementalArchive.ts'
import type { ArchiveDocumentStore } from '../../lib/db/DatabaseArchive.ts'
import type { Vault } from '../vault.ts'

const ARCHIVE_ROOT = '.cnote/index/database'

export class VaultArchiveStore implements ArchiveDocumentStore {
  private readonly vault: Vault

  constructor(vault: Vault) {
    this.vault = vault
  }

  async readHead(): Promise<string | null> {
    const path = `${ARCHIVE_ROOT}/HEAD.json`
    return await this.vault.stat(path) ? this.vault.read(path) : null
  }

  readCheckpoint(hash: string): Promise<string> {
    return this.vault.read(`${ARCHIVE_ROOT}/checkpoints/${hash}.json`)
  }

  readDelta(hash: string): Promise<string> {
    return this.vault.read(`${ARCHIVE_ROOT}/deltas/${hash}.json`)
  }

  async publish(output: ArchiveDocumentOutput): Promise<boolean> {
    await this.ensureDirectories()
    if (output.checkpoint)
      await this.writeImmutable('checkpoints', output.checkpoint)
    if (output.delta) await this.writeImmutable('deltas', output.delta)
    const path = `${ARCHIVE_ROOT}/HEAD.json`
    const current = await this.readHead()
    const currentHash = current === null ? null : await hashText(current)
    if (currentHash !== output.expectedHeadHash) return false
    if (currentHash !== output.head.hash)
      await this.vault.write(path, output.head.content)
    return true
  }

  async clear(): Promise<void> {
    if (await this.vault.stat(ARCHIVE_ROOT))
      await this.vault.remove(ARCHIVE_ROOT)
  }

  withLock<T>(run: () => Promise<T>): Promise<T> {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
    return locks
      ? locks.request(`database-archive:${this.vault.cacheKey}`, run)
      : run()
  }

  private async writeImmutable(
    directory: 'checkpoints' | 'deltas',
    document: ArchiveDocumentReference,
  ): Promise<void> {
    const path = `${ARCHIVE_ROOT}/${directory}/${document.hash}.json`
    if (await this.vault.stat(path)) {
      if (await this.vault.read(path) !== document.content)
        throw new Error(`Database archive hash collision at ${path}`)
      return
    }
    await this.vault.write(path, document.content)
  }

  private async ensureDirectories(): Promise<void> {
    for (const path of [
      '.cnote',
      '.cnote/index',
      ARCHIVE_ROOT,
      `${ARCHIVE_ROOT}/checkpoints`,
      `${ARCHIVE_ROOT}/deltas`,
    ]) {
      if (!(await this.vault.stat(path))) await this.vault.mkdir(path)
    }
  }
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
