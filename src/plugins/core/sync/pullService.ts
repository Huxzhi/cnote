import { IndexedEntryDatabase } from '../../../lib/db/index.ts'
import { dirname, splitPath, type Vault } from '../../../vault/vault.ts'
import type { RemoteFileEntry, RemoteFileProvider } from './remoteProvider.ts'

const CATALOG_COLLECTION = 'device-sync-catalog'

interface CachedRemoteFileEntry extends RemoteFileEntry {
  providerId: string
  localMtime: number
  localSize: number
}

export interface SyncDownloadResult {
  downloaded: number
  skipped: number
  bytes: number
  conflicts: string[]
  configurationDownloaded: boolean
}

/** Pull-only bootstrap service. It never deletes or uploads user files. */
export class SyncDownloadService {
  private readonly vault: Vault
  private readonly database: IndexedEntryDatabase

  constructor(vault: Vault) {
    this.vault = vault
    this.database = new IndexedEntryDatabase(vault.cacheKey)
  }

  async download(provider: RemoteFileProvider): Promise<SyncDownloadResult> {
    const previous = await this.database.read<CachedRemoteFileEntry>(
      CATALOG_COLLECTION,
    )
    const remote = await provider.listFiles()
    validateRemoteSnapshot(remote)
    let downloaded = 0
    let skipped = 0
    let bytes = 0
    let configurationDownloaded = false
    const conflicts: string[] = []
    const nextCatalog = new Map<string, CachedRemoteFileEntry>()

    for (const entry of [...remote].sort(compareDownloadOrder)) {
      const local = await this.vault.stat(entry.path)
      const cached = previous.get(entry.path)
      const sameProvider = cached?.providerId === provider.id
      if (
        local?.kind === 'file' &&
        entry.revision !== undefined &&
        sameProvider &&
        cached?.revision === entry.revision &&
        cached
      ) {
        skipped++
        nextCatalog.set(entry.path, cached)
        continue
      }
      const localChanged = local?.kind === 'file' && sameProvider && cached &&
        (local.mtime !== cached.localMtime || local.size !== cached.localSize)
      const firstContactCollision = local?.kind === 'file' && !sameProvider &&
        !entry.path.startsWith('.cnote/')
      if (localChanged || firstContactCollision) {
        conflicts.push(entry.path)
        if (sameProvider && cached) nextCatalog.set(entry.path, cached)
        continue
      }
      const content = await provider.readFile(entry.path)
      if (entry.size > 0 && content.byteLength !== entry.size)
        throw new Error(`远程文件大小在下载期间发生变化：${entry.path}`)
      await ensureParentDirectories(this.vault, entry.path)
      await this.vault.writeBinary(entry.path, content)
      const written = await this.vault.stat(entry.path)
      if (written?.kind !== 'file')
        throw new Error(`远程文件没有正确写入：${entry.path}`)
      nextCatalog.set(entry.path, {
        ...entry,
        providerId: provider.id,
        localMtime: written.mtime,
        localSize: written.size,
      })
      downloaded++
      bytes += content.byteLength
      if (entry.path.startsWith('.cnote/')) configurationDownloaded = true
    }

    await this.database.save(
      CATALOG_COLLECTION,
      nextCatalog,
      { journal: false },
    )
    return {
      downloaded,
      skipped,
      bytes,
      conflicts: conflicts.sort(),
      configurationDownloaded,
    }
  }
}

function validateRemoteSnapshot(entries: readonly RemoteFileEntry[]): void {
  const paths = new Set<string>()
  for (const entry of entries) {
    if (
      !entry.path ||
      entry.path.startsWith('/') ||
      entry.path.split('/').some((part) => !part || part === '.' || part === '..')
    ) throw new Error(`远程返回了非法路径：${entry.path}`)
    if (paths.has(entry.path)) throw new Error(`远程文件列表包含重复路径：${entry.path}`)
    paths.add(entry.path)
  }
}

async function ensureParentDirectories(vault: Vault, path: string): Promise<void> {
  let current = ''
  for (const segment of splitPath(dirname(path))) {
    current = current ? `${current}/${segment}` : segment
    const stat = await vault.stat(current)
    if (!stat) await vault.mkdir(current)
    else if (stat.kind !== 'folder')
      throw new Error(`文件的父路径不是文件夹：${current}`)
  }
}

function compareDownloadOrder(
  left: RemoteFileEntry,
  right: RemoteFileEntry,
): number {
  return downloadPriority(left.path) - downloadPriority(right.path) ||
    left.path.localeCompare(right.path)
}

function downloadPriority(path: string): number {
  if (path.endsWith('/HEAD.json')) return 2
  if (path.startsWith('.cnote/')) return 0
  return 1
}
