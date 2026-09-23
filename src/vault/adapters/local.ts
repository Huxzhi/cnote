import type {
  FileStat,
  ScannedVaultEntry,
  VaultCapabilities,
  VaultDirectoryBatch,
  VaultEntry,
  VaultScanOptions,
} from './VaultAdapter.ts'
import {
  VaultAdapter,
  basename,
  dirname,
  isValidName,
  joinPath,
  splitPath,
} from './VaultAdapter.ts'
import { canObserveFileSystem, observeFileSystem } from './observer.ts'
import { isSwapPath, writeFileContent } from './fileSystemWrite.ts'
import {
  requestResult,
  transactionComplete,
  usingIndexedDatabase,
  type IndexedDatabaseDefinition,
} from '../../lib/db/indexedDb.ts'

// File System Access API 的 picker / 权限 / move 尚未进入 lib.dom，本地补型。
declare global {
  interface Window {
    showDirectoryPicker(options?: {
      mode?: 'read' | 'readwrite'
    }): Promise<FileSystemDirectoryHandle>
  }
  interface FileSystemHandle {
    queryPermission(descriptor?: {
      mode?: 'read' | 'readwrite'
    }): Promise<PermissionState>
    requestPermission(descriptor?: {
      mode?: 'read' | 'readwrite'
    }): Promise<PermissionState>
  }
  interface FileSystemFileHandle {
    move(parent: FileSystemDirectoryHandle, newName: string): Promise<void>
  }
}

// ---- IndexedDB 句柄存储（刷新后重开上次的文件夹） ----

const STORE = 'handles'
const VAULT_KEY = 'vault-dir'
const VAULTS_KEY = 'vault-dirs'
const LAST_VAULT_KIND_KEY = 'last-vault-kind'
const LAST_MANAGED_VAULT_KEY = 'last-managed-vault'

export type LastVaultKind = 'local' | 'opfs'

interface StoredVaultRecord {
  handle: FileSystemDirectoryHandle
  id: string
}

export interface StoredVaultInfo {
  id: string
  name: string
  permission: PermissionState
}

const LOCAL_VAULT_DATABASE: IndexedDatabaseDefinition = {
  name: 'cnote',
  version: 1,
  upgrade(database) {
    if (!database.objectStoreNames.contains(STORE))
      database.createObjectStore(STORE)
  },
}

async function idbGet(key: string): Promise<unknown> {
  return usingIndexedDatabase(LOCAL_VAULT_DATABASE, async (database) => {
    const transaction = database.transaction(STORE, 'readonly')
    const result = await requestResult(
      transaction.objectStore(STORE).get(key),
    )
    await transactionComplete(transaction)
    return result
  })
}

async function idbSet(key: string, value: unknown): Promise<void> {
  await usingIndexedDatabase(LOCAL_VAULT_DATABASE, async (database) => {
    const transaction = database.transaction(STORE, 'readwrite')
    transaction.objectStore(STORE).put(value, key)
    await transactionComplete(transaction)
  })
}

async function storedVault(): Promise<StoredVaultRecord | null> {
  try {
    const stored = await idbGet(VAULT_KEY)
    return isStoredVaultRecord(stored) ? stored : null
  } catch {
    return null
  }
}

async function storedVaults(): Promise<StoredVaultRecord[]> {
  try {
    const value = await idbGet(VAULTS_KEY)
    const values = Array.isArray(value) ? value.filter(isStoredVaultRecord) : []
    const last = await storedVault()
    if (last && !values.some((record) => record.id === last.id))
      values.unshift(last)
    return values
  } catch {
    const last = await storedVault()
    return last ? [last] : []
  }
}

async function rememberStoredVault(
  handle: FileSystemDirectoryHandle,
): Promise<StoredVaultRecord> {
  const previous = await storedVaults()
  let existing: StoredVaultRecord | null = null
  for (const record of previous) {
    try {
      if (await handle.isSameEntry(record.handle)) {
        existing = record
        break
      }
    } catch {
      // Ignore stale handles and retain them in the history list.
    }
  }
  const current = existing ?? { handle, id: crypto.randomUUID() }
  const values = [
    current,
    ...previous.filter((record) => record.id !== current.id),
  ]
  await Promise.all([
    idbSet(VAULT_KEY, current),
    idbSet(VAULTS_KEY, values),
  ]).catch(() => {})
  return current
}

export async function getLastVaultKind(): Promise<LastVaultKind | null> {
  try {
    const value = await idbGet(LAST_VAULT_KIND_KEY)
    return value === 'local' || value === 'opfs' ? value : null
  } catch {
    return null
  }
}

export async function setLastVaultKind(kind: LastVaultKind): Promise<void> {
  await idbSet(LAST_VAULT_KIND_KEY, kind).catch(() => {})
}

export async function getLastManagedVaultName(): Promise<string | null> {
  try {
    const value = await idbGet(LAST_MANAGED_VAULT_KEY)
    return typeof value === 'string' && value !== '' ? value : null
  } catch {
    return null
  }
}

export async function setLastManagedVaultName(name: string): Promise<void> {
  await idbSet(LAST_MANAGED_VAULT_KEY, name).catch(() => {})
}

// ---- 后端实现：每次调用从根句柄按路径段下钻（不缓存句柄，正确性优先） ----

class FsAccessVault extends VaultAdapter {
  readonly cacheKey: string
  readonly capabilities: VaultCapabilities = {
    watch: canObserveFileSystem(),
  }
  private rootHandle: FileSystemDirectoryHandle

  constructor(root: FileSystemDirectoryHandle, cacheKey: string) {
    super()
    this.rootHandle = root
    this.cacheKey = cacheKey
  }

  private async dirHandle(
    dirPath: string,
    create = false,
  ): Promise<FileSystemDirectoryHandle> {
    let handle = this.rootHandle
    for (const seg of splitPath(dirPath)) {
      handle = await handle.getDirectoryHandle(seg, { create })
    }
    return handle
  }

  private async fileHandle(
    path: string,
    create = false,
  ): Promise<FileSystemFileHandle> {
    const dir = await this.dirHandle(dirname(path))
    return dir.getFileHandle(basename(path), { create })
  }

  async list(dirPath: string): Promise<VaultEntry[]> {
    const dir = await this.dirHandle(dirPath)
    const folders: VaultEntry[] = []
    const files: VaultEntry[] = []
    for await (const [name, handle] of dir.entries()) {
      if (isSwapPath(name)) continue
      const entry: VaultEntry = {
        name,
        path: joinPath(dirPath, name),
        kind: handle.kind === 'directory' ? 'folder' : 'file',
      }
      ;(entry.kind === 'folder' ? folders : files).push(entry)
    }
    const byName = (a: VaultEntry, b: VaultEntry) =>
      a.name.localeCompare(b.name)
    folders.sort(byName)
    files.sort(byName)
    return [...folders, ...files]
  }

  override startWatching(): (() => void) | null {
    return observeFileSystem(this.rootHandle, (changes) =>
      this.publishObservedChanges(changes),
    )
  }

  async scanAll(
    options: VaultScanOptions = {},
  ): Promise<VaultDirectoryBatch[]> {
    const concurrency = Math.max(1, Math.floor(options.concurrency ?? 8))
    const batches: VaultDirectoryBatch[] = []
    let directories: Array<{
      path: string
      handle: FileSystemDirectoryHandle
    }> = [{ path: '', handle: this.rootHandle }]

    while (directories.length > 0) {
      const listed = await mapLimit(
        directories,
        concurrency,
        async ({ path, handle }) => {
          const values: Array<{
            entry: VaultEntry
            handle: FileSystemHandle
          }> = []
          for await (const [name, childHandle] of handle.entries()) {
            if (isSwapPath(name)) continue
            const entry: VaultEntry = {
              name,
              path: joinPath(path, name),
              kind: childHandle.kind === 'directory' ? 'folder' : 'file',
            }
            if (options.include?.(entry) === false) continue
            values.push({ entry, handle: childHandle })
          }
          return { dir: path, values }
        },
      )

      const nextDirectories: typeof directories = []
      for (const result of listed) {
        const scanned = await mapLimit(
          result.values,
          concurrency,
          async ({ entry, handle }): Promise<ScannedVaultEntry> => {
            if (handle.kind === 'directory') {
              nextDirectories.push({
                path: entry.path,
                handle: handle as FileSystemDirectoryHandle,
              })
              return {
                ...entry,
                stat: { kind: 'folder', mtime: 0, size: 0 },
              }
            }
            const file = await (handle as FileSystemFileHandle).getFile()
            return {
              ...entry,
              stat: {
                kind: 'file',
                mtime: file.lastModified,
                size: file.size,
              },
            }
          },
        )
        scanned.sort((left, right) => {
          if (left.kind !== right.kind) return left.kind === 'folder' ? -1 : 1
          return left.name.localeCompare(right.name)
        })
        const batch = { dir: result.dir, entries: scanned }
        batches.push(batch)
        options.onDirectory?.(batch)
      }
      directories = nextDirectories
    }
    return batches
  }

  async read(path: string): Promise<string> {
    const fh = await this.fileHandle(path)
    const file = await fh.getFile()
    return file.text()
  }

  async readBinary(path: string): Promise<Uint8Array> {
    const fh = await this.fileHandle(path)
    const file = await fh.getFile()
    return new Uint8Array(await file.arrayBuffer())
  }

  async write(path: string, content: string): Promise<void> {
    await this.writeContent(path, content)
  }

  async writeBinary(path: string, content: Uint8Array): Promise<void> {
    await this.writeContent(path, content)
  }

  private async writeContent(
    path: string,
    content: string | Uint8Array,
  ): Promise<void> {
    const existed = (await this.stat(path)) !== null
    const fh = await this.fileHandle(path, true)
    await writeFileContent(fh, content)
    this.trigger(existed ? 'modify' : 'create', path)
  }

  async stat(path: string): Promise<FileStat | null> {
    if (path === '') return { kind: 'folder', mtime: 0, size: 0 }
    let dir: FileSystemDirectoryHandle
    try {
      dir = await this.dirHandle(dirname(path))
    } catch {
      return null
    }
    const name = basename(path)
    try {
      const fh = await dir.getFileHandle(name)
      const file = await fh.getFile()
      return { kind: 'file', mtime: file.lastModified, size: file.size }
    } catch {
      // 不是文件，试目录
    }
    try {
      await dir.getDirectoryHandle(name)
      return { kind: 'folder', mtime: 0, size: 0 }
    } catch {
      return null
    }
  }

  async mkdir(path: string): Promise<void> {
    if (!isValidName(basename(path)))
      throw new Error(`非法名称: "${basename(path)}"`)
    if (await this.stat(path)) throw new Error(`已存在: "${path}"`)
    const parent = await this.dirHandle(dirname(path))
    await parent.getDirectoryHandle(basename(path), { create: true })
    this.trigger('create', path)
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    if (!isValidName(basename(newPath)))
      throw new Error(`非法名称: "${basename(newPath)}"`)
    if (await this.stat(newPath)) throw new Error(`目标已存在: "${newPath}"`)
    const st = await this.stat(oldPath)
    if (!st) throw new Error(`源不存在: "${oldPath}"`)
    if (st.kind === 'file') {
      const fh = await this.fileHandle(oldPath)
      const targetDir = await this.dirHandle(dirname(newPath))
      await fh.move(targetDir, basename(newPath))
      this.trigger('rename', oldPath, newPath)
      return
    }
    // FSA 不支持目录移动：递归复制 + 删除（复制产生的 create 与旧目录的
    // delete 事件是该实现的伴生产物，消费者可容忍）
    await this.copyFolder(oldPath, newPath)
    await this.remove(oldPath)
    this.trigger('rename', oldPath, newPath)
  }

  private async copyFolder(src: string, dest: string): Promise<void> {
    await this.dirHandle(dest, true)
    for (const entry of await this.list(src)) {
      const destChild = joinPath(dest, entry.name)
      if (entry.kind === 'folder') await this.copyFolder(entry.path, destChild)
      else await this.write(destChild, await this.read(entry.path))
    }
  }

  async remove(path: string): Promise<void> {
    if (path === '') throw new Error('不能删除根目录')
    const dir = await this.dirHandle(dirname(path))
    await dir.removeEntry(basename(path), { recursive: true })
    this.trigger('delete', path)
  }
}

async function mapLimit<T, R>(
  values: readonly T[],
  limit: number,
  mapper: (value: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(values.length)
  let cursor = 0
  const workers = Array.from(
    { length: Math.min(Math.max(1, limit), values.length) },
    async () => {
      while (cursor < values.length) {
        const index = cursor++
        results[index] = await mapper(values[index], index)
      }
    },
  )
  await Promise.all(workers)
  return results
}

// ---- 对外入口 ----

export async function openVaultViaPicker(): Promise<VaultAdapter> {
  const handle = await window.showDirectoryPicker({ mode: 'readwrite' })
  const stored = await rememberStoredVault(handle)
  await setLastVaultKind('local')
  return new FsAccessVault(handle, stored.id)
}

export async function getStoredVaultInfo(): Promise<{
  name: string
  permission: PermissionState
} | null> {
  const stored = await storedVault()
  if (!stored) return null
  const permission = await stored.handle.queryPermission({ mode: 'readwrite' })
  return { name: stored.handle.name, permission }
}

export async function listStoredVaults(): Promise<StoredVaultInfo[]> {
  const values = await storedVaults()
  return Promise.all(
    values.map(async (stored) => ({
      id: stored.id,
      name: stored.handle.name,
      permission: await stored.handle
        .queryPermission({ mode: 'readwrite' })
        .catch(() => 'denied' as PermissionState),
    })),
  )
}

/** 已授权时静默重开；options.request=true 时（需用户手势）弹出权限请求 */
export async function reopenStoredVault(options?: {
  request?: boolean
  id?: string
}): Promise<VaultAdapter | null> {
  const stored = options?.id
    ? ((await storedVaults()).find((record) => record.id === options.id) ??
      null)
    : await storedVault()
  if (!stored) return null
  let permission = await stored.handle.queryPermission({ mode: 'readwrite' })
  if (permission !== 'granted' && options?.request) {
    permission = await stored.handle.requestPermission({ mode: 'readwrite' })
  }
  if (permission !== 'granted') return null
  await rememberStoredVault(stored.handle)
  await setLastVaultKind('local')
  return new FsAccessVault(stored.handle, stored.id)
}

function isStoredVaultRecord(value: unknown): value is StoredVaultRecord {
  return (
    typeof value === 'object' &&
    value !== null &&
    'handle' in value &&
    isDirectoryHandle(value.handle) &&
    'id' in value &&
    typeof value.id === 'string'
  )
}

function isDirectoryHandle(value: unknown): value is FileSystemDirectoryHandle {
  return (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    value.kind === 'directory'
  )
}
