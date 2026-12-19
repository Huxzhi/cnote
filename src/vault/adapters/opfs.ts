import {
  acknowledgePendingFileChanges,
  type PendingFileChange,
  readOperationIntents,
  readPendingFileChanges,
  readRemoteFileCatalog,
  recordPendingArchiveChange,
  recordPendingFileChange,
  removeOperationIntent,
  writeRemoteFileCatalog,
  writeOperationIntent,
} from './opfsState.ts'
import {
  basename,
  dirname,
  isValidName,
  joinPath,
  splitPath,
  VaultAdapter,
  type FileStat,
  type ScannedVaultEntry,
  type VaultCapabilities,
  type VaultDirectoryBatch,
  type VaultEntry,
  type VaultMutationOptions,
  type VaultScanOptions,
} from './VaultAdapter.ts'
import {
  getLastManagedVaultName,
  setLastManagedVaultName,
  setLastVaultKind,
} from './local.ts'
import { canObserveFileSystem, observeFileSystem } from './observer.ts'
import { isSwapPath, writeFileContent } from './fileSystemWrite.ts'
import type {
  RemoteFileEntry,
  RemoteFileSource,
} from './opfs/RemoteFileSource.ts'

const MANAGED_ROOT = 'cnote-vaults'
const STAGING_ROOT = '.cnote/opfs-staging'
const LEGACY_MANAGED_ROOT = 'cnote-vault'

export interface ManagedVaultInfo {
  name: string
  cacheKey: string
}

type OpfsOperationIntent =
  | {
      operationId: string
      type: 'write'
      path: string
      stagePath: string
      mutation: StoredMutation
    }
  | {
      operationId: string
      type: 'mkdir'
      path: string
    }
  | {
      operationId: string
      type: 'remove'
      path: string
      filePaths: string[]
      mutation: StoredMutation
    }
  | {
      operationId: string
      type: 'rename'
      oldPath: string
      newPath: string
      movedFiles: string[]
      mutation: StoredMutation
    }

type StoredMutation = {
  destination?: string
  origin: NonNullable<VaultMutationOptions['origin']>
  archiveChange?: NonNullable<VaultMutationOptions['archiveChange']>
}

export interface ManagedStorageStatus {
  available: boolean
  initialized: boolean
  persisted: boolean
  usage?: number
  quota?: number
}

/**
 * Browser-managed working copy backed by the Origin Private File System.
 * File bodies and MetadataCache archives live in OPFS. IndexedDB stores device-local
 * crash recovery and sync bookkeeping; remote protocols are owned by SyncPlugin.
 */
export class OpfsVault extends VaultAdapter {
  readonly cacheKey: string
  readonly capabilities: VaultCapabilities = {
    watch: canObserveFileSystem(),
  }
  private readonly rootHandle: FileSystemDirectoryHandle
  private remoteSource: RemoteFileSource | null = null
  private readonly remoteFiles = new Map<string, RemoteFileEntry>()
  private readonly pendingFiles = new Map<string, PendingFileChange>()
  private remoteProviderId: string | null = null
  private remoteListingFailed = false
  private remoteRefresh: (() => Promise<void>) | null = null
  private notifyPending: ((path: string, folder: boolean) => void) | null = null
  private readonly localWrites = new Map<string, Promise<unknown>>()

  setRemoteRefresh(
    refresh: (() => Promise<void>) | null,
    notifyPending: ((path: string, folder: boolean) => void) | null = null,
  ): void {
    this.remoteRefresh = refresh
    this.notifyPending = notifyPending
  }

  override getFileTreeStatus() {
    return {
      hasRemoteFiles: true,
      refreshFailed: this.remoteListingFailed,
      hasSavedRemoteTree: this.remoteFiles.size > 0,
    }
  }

  override async refreshFileTreeSource(): Promise<void> {
    if (this.remoteRefresh) return this.remoteRefresh()
    if (this.remoteSource) await this.refreshRemoteFiles()
  }

  constructor(
    rootHandle: FileSystemDirectoryHandle,
    cacheKey = 'opfs:browser-managed',
  ) {
    super()
    this.rootHandle = rootHandle
    this.cacheKey = cacheKey
  }

  override startWatching(): (() => void) | null {
    return observeFileSystem(this.rootHandle, (changes) =>
      this.publishObservedChanges(changes),
    )
  }

  setRemoteSource(source: RemoteFileSource | null): void {
    if (this.remoteSource?.id === source?.id) {
      this.remoteSource = source
      return
    }
    this.remoteSource = source
    if (source && this.remoteProviderId && source.id !== this.remoteProviderId)
      this.remoteFiles.clear()
  }

  getRemoteSource(): RemoteFileSource | null {
    return this.remoteSource
  }

  getRemoteFiles(): ReadonlyMap<string, RemoteFileEntry> {
    return this.remoteFiles
  }

  /** Commit the server's responses before clearing only the edits actually sent. */
  async acceptPublished(
    source: RemoteFileSource,
    updates: ReadonlyMap<string, RemoteFileEntry | null>,
    changes: readonly PendingFileChange[],
  ): Promise<void> {
    if (this.remoteSource !== source) throw new Error('远程文件源已切换')
    for (const [path, entry] of updates) {
      if (entry) this.remoteFiles.set(path, entry)
      else this.remoteFiles.delete(path)
    }
    if (updates.size) await writeRemoteFileCatalog(this.cacheKey, source.id, [...this.remoteFiles.values()])
    await acknowledgePendingFileChanges(this.cacheKey, changes)
    for (const change of changes) {
      if (this.pendingFiles.get(change.path)?.localRevision === change.localRevision)
        this.pendingFiles.delete(change.path)
    }
    if (changes.some(change => change.operation === 'remove')) this.trigger('rescan')
  }

  async refreshRemoteFiles(): Promise<readonly RemoteFileEntry[]> {
    const source = this.remoteSource
    if (!source) throw new Error('OPFS Vault 尚未配置远程文件源')
    try {
      const entries = await source.listFiles()
      const next = new Map<string, RemoteFileEntry>()
      for (const entry of entries) {
        if (isSwapPath(entry.path)) continue
        this.assertPath(entry.path)
        if (!entry.revision)
          throw new Error(`远程文件缺少 revision：${entry.path}`)
        if (next.has(entry.path))
          throw new Error(`远程文件列表包含重复路径：${entry.path}`)
        next.set(entry.path, { ...entry })
      }
      if (this.remoteSource !== source) throw new Error('远程文件源已切换，请重新刷新目录')
      await writeRemoteFileCatalog(this.cacheKey, source.id, [...next.values()])
      this.remoteFiles.clear()
      for (const [path, entry] of next) this.remoteFiles.set(path, entry)
      this.remoteProviderId = source.id
      this.remoteListingFailed = false
      this.trigger('rescan')
      return [...this.remoteFiles.values()]
    } catch (error) {
      this.remoteListingFailed = true
      this.trigger('rescan')
      throw error
    }
  }

  /** Restores the sparse working tree before a remote provider is available. */
  async restoreDeviceState(): Promise<void> {
    const [catalog, pending] = await Promise.all([
      readRemoteFileCatalog(this.cacheKey),
      readPendingFileChanges(this.cacheKey),
    ])
    this.remoteFiles.clear()
    this.remoteProviderId = catalog?.providerId ?? null
    for (const entry of catalog?.entries ?? [])
      if (!isSwapPath(entry.path)) this.remoteFiles.set(entry.path, { ...entry })
    this.pendingFiles.clear()
    for (const entry of pending) this.pendingFiles.set(entry.path, entry)
  }

  /** Downloads one known remote file without recording it as a local edit. */
  async downloadRemoteFile(path: string): Promise<FileStat> {
    const source = this.remoteSource
    if (!source) throw new Error('OPFS Vault 尚未配置远程文件源')
    const entry = this.remoteFiles.get(path)
    if (!entry) throw new Error(`远程文件列表中不存在：${path}`)
    if (this.isRemoved(path)) throw new Error(`文件已在本地删除：${path}`)
    const content = await source.readFile(path, entry.revision)
    if (entry.size > 0 && content.byteLength !== entry.size)
      throw new Error(`远程文件大小在下载期间发生变化：${path}`)
    await this.withLocalWrite(path, async () => {
      if (source !== this.remoteSource || this.remoteFiles.get(path)?.revision !== entry.revision)
        throw new Error(`下载期间远端版本已变化：${path}`)
      if (!source.readOnly &&
        (await readPendingFileChanges(this.cacheKey, true)).some(change => change.path === path))
        throw new Error(`下载期间本地文件已修改：${path}`)
      await this.writeContent(path, content, {
        createParents: true,
        mutation: { origin: 'remote-download' },
      })
      await source.onMaterialized?.(path, content, entry.revision)
    })
    const written = await this.localStat(path)
    if (written?.kind !== 'file')
      throw new Error(`远程文件没有正确写入：${path}`)
    return written
  }

  async recoverPendingOperations(): Promise<void> {
    const values = await readOperationIntents(this.cacheKey)
    for (const value of values) {
      const intent = parseOperationIntent(value)
      if (!intent) continue
      try {
        await this.recoverIntent(intent)
        await removeOperationIntent(this.cacheKey, intent.operationId)
      } catch {
        // Leave the intent in place. The next open retries the idempotent action.
      }
    }
  }

  async list(dirPath: string): Promise<VaultEntry[]> {
    const directory = await this.stat(dirPath)
    if (!directory || directory.kind !== 'folder')
      throw new Error(`目录不存在: "${dirPath}"`)
    const entries = (await this.scanAll()).flatMap((batch) => batch.entries)
    return entries
      .filter((entry) => dirname(entry.path) === dirPath)
      .map(({ name, path, kind }) => ({ name, path, kind }))
      .sort(compareEntries)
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
                availability: 'local',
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
      }
      directories = nextDirectories
    }
    return this.mergeRemoteBatches(batches, options)
  }

  private mergeRemoteBatches(
    localBatches: readonly VaultDirectoryBatch[],
    options: VaultScanOptions,
  ): VaultDirectoryBatch[] {
    const entries = new Map<string, ScannedVaultEntry>()
    for (const entry of localBatches.flatMap((batch) => batch.entries))
      entries.set(entry.path, entry)

    const addRemoteFolder = (path: string) => {
      if (!path || entries.has(path) || this.isRemoved(path)) return
      const entry: VaultEntry = {
        name: basename(path),
        path,
        kind: 'folder',
      }
      if (options.include?.(entry) === false) return
      addRemoteFolder(dirname(path))
      entries.set(path, {
        ...entry,
        stat: {
          kind: 'folder',
          mtime: 0,
          size: 0,
          availability: 'remote',
        },
      })
    }

    for (const remote of this.remoteFiles.values()) {
      if (this.isRemoved(remote.path) || entries.has(remote.path)) continue
      if (remote.folder) {
        addRemoteFolder(remote.path)
        continue
      }
      const entry: VaultEntry = {
        name: basename(remote.path),
        path: remote.path,
        kind: 'file',
      }
      if (options.include?.(entry) === false) continue
      addRemoteFolder(dirname(remote.path))
      entries.set(remote.path, {
        ...entry,
        stat: {
          kind: 'file',
          mtime: 0,
          size: remote.size,
          sourceRevision: remote.revision,
          availability: 'remote',
        },
      })
    }

    const byDirectory = new Map<string, ScannedVaultEntry[]>()
    for (const entry of entries.values()) {
      const dir = dirname(entry.path)
      const values = byDirectory.get(dir) ?? []
      values.push(entry)
      byDirectory.set(dir, values)
    }
    const directories = new Set<string>([''])
    for (const entry of entries.values()) {
      if (entry.kind === 'folder') directories.add(entry.path)
    }
    return [...directories]
      .sort((left, right) =>
        splitPath(left).length - splitPath(right).length ||
        left.localeCompare(right))
      .map((dir) => {
        const batch = {
          dir,
          entries: (byDirectory.get(dir) ?? []).sort(compareScannedEntries),
        }
        options.onDirectory?.(batch)
        return batch
      })
  }

  private isRemoved(path: string): boolean {
    for (const change of this.pendingFiles.values()) {
      if (
        change.operation === 'remove' &&
        (path === change.path || path.startsWith(`${change.path}/`))
      ) return true
    }
    return false
  }

  async read(path: string): Promise<string> {
    if (
      !(await this.localStat(path)) &&
      this.remoteFiles.has(path) &&
      !this.isRemoved(path)
    )
      await this.materializeForRead(path)
    return (await (await this.fileHandle(path)).getFile()).text()
  }

  async readBinary(path: string): Promise<Uint8Array> {
    if (
      !(await this.localStat(path)) &&
      this.remoteFiles.has(path) &&
      !this.isRemoved(path)
    )
      await this.materializeForRead(path)
    const file = await (await this.fileHandle(path)).getFile()
    return new Uint8Array(await file.arrayBuffer())
  }

  async write(
    path: string,
    content: string,
    options?: VaultMutationOptions,
  ): Promise<void> {
    await this.withLocalWrite(path, () => this.writeContent(path, content, { mutation: mutationOf(options) }))
  }

  private async withLocalWrite<T>(path: string, write: () => Promise<T>): Promise<T> {
    const locks = globalThis.navigator?.locks
    if (locks) return locks.request(`cnote:opfs-write:${JSON.stringify([this.cacheKey, path])}`, write)
    const previous = this.localWrites.get(path) ?? Promise.resolve()
    const next = previous.catch(() => {}).then(write)
    this.localWrites.set(path, next)
    try { return await next }
    finally { if (this.localWrites.get(path) === next) this.localWrites.delete(path) }
  }

  private async materializeForRead(path: string): Promise<void> {
    if (!this.remoteSource || globalThis.navigator?.onLine === false)
      throw new Error('此文件尚未下载，需要联网')
    try {
      await this.downloadRemoteFile(path)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      throw new Error(`此文件尚未下载，需要联网；下载失败：${detail}`, { cause: error })
    }
  }

  async writeBinary(
    path: string,
    content: Uint8Array,
    options?: VaultMutationOptions,
  ): Promise<void> {
    await this.withLocalWrite(path, () => this.writeContent(path, content, { mutation: mutationOf(options) }))
  }

  async stat(path: string): Promise<FileStat | null> {
    const local = await this.localStat(path)
    if (local) return { ...local, availability: 'local' }
    if (this.isRemoved(path)) return null
    const remote = this.remoteFiles.get(path)
    if (remote) {
      return {
        kind: remote.folder ? 'folder' : 'file',
        mtime: 0,
        size: remote.size,
        sourceRevision: remote.revision,
        availability: 'remote',
      }
    }
    if ([...this.remoteFiles.keys()].some((entry) =>
      !this.isRemoved(entry) && entry.startsWith(`${path}/`))) {
      return {
        kind: 'folder',
        mtime: 0,
        size: 0,
        availability: 'remote',
      }
    }
    return null
  }

  /** Physical OPFS state, excluding remote-only logical entries. */
  async localStat(path: string): Promise<FileStat | null> {
    if (path === '') return { kind: 'folder', mtime: 0, size: 0 }
    let parent: FileSystemDirectoryHandle
    try {
      parent = await this.dirHandle(dirname(path))
    } catch {
      return null
    }
    const name = basename(path)
    try {
      const file = await (await parent.getFileHandle(name)).getFile()
      return { kind: 'file', mtime: file.lastModified, size: file.size }
    } catch {
      // Try the directory form below.
    }
    try {
      await parent.getDirectoryHandle(name)
      return { kind: 'folder', mtime: 0, size: 0 }
    } catch {
      return null
    }
  }

  async mkdir(
    path: string,
    options?: VaultMutationOptions,
  ): Promise<void> {
    this.assertPath(path)
    if (await this.stat(path)) throw new Error(`目标已存在: "${path}"`)
    await this.requireParentDirectory(path)
    const operationId = createOperationId()
    const intent: OpfsOperationIntent = {
      operationId,
      type: 'mkdir',
      path,
    }
    await writeOperationIntent(this.cacheKey, operationId, intent)
    await this.createDirectory(path)
    await removeOperationIntent(this.cacheKey, operationId)
    if (!options?.origin || options.origin === 'user') this.notifyPending?.(path, true)
    this.trigger('create', path)
  }

  async rename(
    oldPath: string,
    newPath: string,
    options?: VaultMutationOptions,
  ): Promise<void> {
    this.assertPath(oldPath)
    this.assertPath(newPath)
    if (await this.stat(newPath)) throw new Error(`目标已存在: "${newPath}"`)
    if (!(await this.stat(oldPath))) throw new Error(`源不存在: "${oldPath}"`)
    await this.requireParentDirectory(newPath)
    const movedFiles = await this.collectFilePaths(oldPath)
    const operationId = createOperationId()
    const intent: OpfsOperationIntent = {
      operationId,
      type: 'rename',
      oldPath,
      newPath,
      movedFiles,
      mutation: this.structuralMutation(options),
    }
    await writeOperationIntent(this.cacheKey, operationId, intent)
    await this.applyRename(oldPath, newPath)
    await this.trackRename(oldPath, newPath, movedFiles, intent.mutation)
    await removeOperationIntent(this.cacheKey, operationId)
    if (intent.mutation.origin === 'user') this.notifyPending?.(newPath, false)
    this.trigger('rename', oldPath, newPath)
  }

  async remove(
    path: string,
    options?: VaultMutationOptions,
  ): Promise<void> {
    this.assertPath(path)
    if (!(await this.stat(path))) throw new Error(`路径不存在: "${path}"`)
    const removedFiles = await this.collectFilePaths(path)
    const operationId = createOperationId()
    const intent: OpfsOperationIntent = {
      operationId,
      type: 'remove',
      path,
      filePaths: removedFiles,
      mutation: this.structuralMutation(options),
    }
    await writeOperationIntent(this.cacheKey, operationId, intent)
    await this.removeIfPresent(path)
    for (const file of removedFiles)
      await this.trackFileChange(file, 'remove', intent.mutation)
    await removeOperationIntent(this.cacheKey, operationId)
    if (intent.mutation.origin === 'user') this.notifyPending?.(path, false)
    this.trigger('delete', path)
  }

  private async writeContent(
    path: string,
    content: string | Uint8Array,
    options: {
      createParents?: boolean
      mutation?: StoredMutation
    } = {},
  ): Promise<void> {
    this.assertPath(path)
    if (options.createParents) await this.dirHandle(dirname(path), true)
    else {
      await this.requireParentDirectory(path)
      if (this.remoteSource && !this.remoteSource.readOnly) await this.dirHandle(dirname(path), true)
    }
    const existed = (await this.stat(path)) !== null
    const operationId = createOperationId()
    const stagePath = `${STAGING_ROOT}/${operationId}`
    const intent: OpfsOperationIntent = {
      operationId,
      type: 'write',
      path,
      stagePath,
      mutation: options.mutation ?? { origin: 'user' },
    }
    await writeOperationIntent(this.cacheKey, operationId, intent)
    await this.dirHandle(STAGING_ROOT, true)
    await this.writeRaw(stagePath, content, true)
    await this.copyFile(stagePath, path, true)
    await this.removeIfPresent(stagePath)
    await this.trackFileChange(path, 'set', intent.mutation)
    await removeOperationIntent(this.cacheKey, operationId)
    if (intent.mutation.origin === 'user') this.notifyPending?.(path, false)
    this.trigger(existed ? 'modify' : 'create', path)
  }

  private async collectFilePaths(path: string): Promise<string[]> {
    const stat = await this.stat(path)
    if (!stat) return []
    if (stat.kind === 'file') return [path]
    const files: string[] = []
    for (const entry of await this.list(path)) {
      if (entry.kind === 'file') files.push(entry.path)
      else files.push(...(await this.collectFilePaths(entry.path)))
    }
    return files
  }

  private async trackRename(
    oldPath: string,
    newPath: string,
    movedFiles: readonly string[],
    mutation: StoredMutation,
  ): Promise<void> {
    for (const oldFile of movedFiles) {
      const suffix = oldFile === oldPath ? '' : oldFile.slice(oldPath.length)
      await this.trackFileChange(oldFile, 'remove', mutation)
      await this.trackFileChange(`${newPath}${suffix}`, 'set', mutation)
    }
  }

  private async trackFileChange(
    path: string,
    operation: PendingFileChange['operation'],
    mutation: StoredMutation,
  ): Promise<void> {
    if (mutation.origin === 'user') {
      const change = await recordPendingFileChange(
        this.cacheKey,
        path,
        operation,
        mutation.destination,
      )
      this.pendingFiles.set(path, change)
      return
    }
    if (mutation.origin === 'metadata-cache' && mutation.archiveChange) {
      const { root, headHash, generation } = mutation.archiveChange
      await recordPendingArchiveChange(
        this.cacheKey,
        root,
        headHash,
        generation,
      )
    }
  }

  private structuralMutation(options?: VaultMutationOptions): StoredMutation {
    const mutation = mutationOf(options)
    if (this.remoteSource && !this.remoteSource.readOnly)
      mutation.destination = this.remoteSource.id
    return mutation
  }

  private async recoverIntent(intent: OpfsOperationIntent): Promise<void> {
    switch (intent.type) {
      case 'write':
        if (await this.stat(intent.stagePath)) {
          await this.copyFile(intent.stagePath, intent.path, true)
          await this.removeIfPresent(intent.stagePath)
        }
        await this.trackFileChange(intent.path, 'set', intent.mutation)
        return
      case 'mkdir':
        await this.createDirectory(intent.path)
        return
      case 'remove':
        await this.removeIfPresent(intent.path)
        for (const file of intent.filePaths)
          await this.trackFileChange(file, 'remove', intent.mutation)
        return
      case 'rename':
        if (await this.stat(intent.oldPath)) {
          await this.applyRename(intent.oldPath, intent.newPath)
        }
        await this.trackRename(
          intent.oldPath,
          intent.newPath,
          intent.movedFiles,
          intent.mutation,
        )
        return
    }
  }

  private async applyRename(oldPath: string, newPath: string): Promise<void> {
    const source = await this.stat(oldPath)
    if (!source) return
    if (source.kind === 'file') {
      await this.copyFile(oldPath, newPath, true)
    } else {
      await this.copyDirectory(oldPath, newPath)
    }
    await this.removeIfPresent(oldPath)
  }

  private async copyDirectory(source: string, target: string): Promise<void> {
    await this.dirHandle(target, true)
    for (const entry of await this.list(source)) {
      const targetPath = joinPath(target, entry.name)
      if (entry.kind === 'folder')
        await this.copyDirectory(entry.path, targetPath)
      else await this.copyFile(entry.path, targetPath, true)
    }
  }

  private async copyFile(
    source: string,
    target: string,
    createParents: boolean,
  ): Promise<void> {
    const content = await this.readBinary(source)
    await this.writeRaw(target, content, createParents)
  }

  private async writeRaw(
    path: string,
    content: string | Uint8Array,
    createParents: boolean,
  ): Promise<void> {
    if (createParents) await this.dirHandle(dirname(path), true)
    const file = await this.fileHandle(path, true)
    await writeFileContent(file, content)
  }

  private async createDirectory(path: string): Promise<void> {
    await this.dirHandle(path, true)
  }

  private async removeIfPresent(path: string): Promise<void> {
    const parentPath = dirname(path)
    let parent: FileSystemDirectoryHandle
    try {
      parent = await this.dirHandle(parentPath)
    } catch {
      return
    }
    await parent
      .removeEntry(basename(path), { recursive: true })
      .catch(() => {})
  }

  private async requireParentDirectory(path: string): Promise<void> {
    const parent = await this.stat(dirname(path))
    if (!parent) throw new Error(`父目录不存在: "${dirname(path)}"`)
    if (parent.kind !== 'folder')
      throw new Error(`父路径不是目录: "${dirname(path)}"`)
  }

  private async dirHandle(
    path: string,
    create = false,
  ): Promise<FileSystemDirectoryHandle> {
    let handle = this.rootHandle
    for (const segment of splitPath(path)) {
      handle = await handle.getDirectoryHandle(segment, { create })
    }
    return handle
  }

  private async fileHandle(
    path: string,
    create = false,
  ): Promise<FileSystemFileHandle> {
    const parent = await this.dirHandle(dirname(path))
    return parent.getFileHandle(basename(path), { create })
  }

  private assertPath(path: string): void {
    if (path === '' || splitPath(path).some((part) => !isValidName(part)))
      throw new Error(`非法路径: "${path}"`)
  }
}

export function managedVaultCacheKey(name: string): string {
  return `opfs:${encodeURIComponent(name)}`
}

export function normalizeManagedVaultName(value: string): string {
  const name = value.trim()
  if (
    !isValidName(name) ||
    name.includes('\\') ||
    /[\u0000-\u001f\u007f]/.test(name)
  )
    throw new Error('Vault 名称不能为空，且不能包含路径分隔符或控制字符')
  return name
}

export async function listManagedVaults(): Promise<ManagedVaultInfo[]> {
  return listManagedVaultsIn(await getOpfsRoot())
}

export async function listManagedVaultsIn(
  root: FileSystemDirectoryHandle,
): Promise<ManagedVaultInfo[]> {
  let managed: FileSystemDirectoryHandle
  try {
    managed = await root.getDirectoryHandle(MANAGED_ROOT)
  } catch {
    return []
  }
  const values: ManagedVaultInfo[] = []
  for await (const [name, handle] of managed.entries()) {
    if (handle.kind !== 'directory') continue
    values.push({ name, cacheKey: managedVaultCacheKey(name) })
  }
  return values.sort((left, right) => left.name.localeCompare(right.name))
}

export async function createManagedVault(name: string): Promise<OpfsVault> {
  return createManagedVaultIn(await getOpfsRoot(), name)
}

export async function createManagedVaultIn(
  root: FileSystemDirectoryHandle,
  value: string,
): Promise<OpfsVault> {
  const name = normalizeManagedVaultName(value)
  const managed = await root.getDirectoryHandle(MANAGED_ROOT, { create: true })
  for await (const [existingName, handle] of managed.entries()) {
    if (
      handle.kind === 'directory' &&
      existingName.localeCompare(name, undefined, { sensitivity: 'base' }) === 0
    )
      throw new Error(`Vault “${existingName}” 已存在，请使用其他名称`)
  }
  const handle = await managed.getDirectoryHandle(name, { create: true })
  return prepareManagedVault(handle, name)
}

export async function openManagedVault(name: string): Promise<OpfsVault> {
  const normalized = normalizeManagedVaultName(name)
  const root = await getOpfsRoot()
  const managed = await root.getDirectoryHandle(MANAGED_ROOT)
  const handle = await managed.getDirectoryHandle(normalized)
  return prepareManagedVault(handle, normalized)
}

async function prepareManagedVault(
  handle: FileSystemDirectoryHandle,
  name: string,
): Promise<OpfsVault> {
  const vault = new OpfsVault(handle, managedVaultCacheKey(name))
  await vault.restoreDeviceState()
  await vault.recoverPendingOperations()
  await setLastVaultKind('opfs')
  await setLastManagedVaultName(name)
  await globalThis.navigator?.storage?.persist?.().catch(() => false)
  return vault
}

export async function reopenManagedVault(): Promise<OpfsVault | null> {
  try {
    const name = await getLastManagedVaultName()
    return name
      ? await openManagedVault(name)
      : await reopenLegacyManagedVault()
  } catch {
    return null
  }
}

async function reopenLegacyManagedVault(): Promise<OpfsVault | null> {
  try {
    const root = await getOpfsRoot()
    const handle = await root.getDirectoryHandle(LEGACY_MANAGED_ROOT)
    const vault = new OpfsVault(handle)
    await vault.restoreDeviceState()
    await vault.recoverPendingOperations()
    return vault
  } catch {
    return null
  }
}

export async function getManagedStorageStatus(): Promise<ManagedStorageStatus> {
  if (!supportsOpfs()) {
    return { available: false, initialized: false, persisted: false }
  }
  const estimate: StorageEstimate = await navigator.storage
    .estimate()
    .catch(() => ({}))
  const persisted = await navigator.storage.persisted?.().catch(() => false)
  let initialized = false
  try {
    const root = await getOpfsRoot()
    try {
      await root.getDirectoryHandle(MANAGED_ROOT)
    } catch {
      await root.getDirectoryHandle(LEGACY_MANAGED_ROOT)
    }
    initialized = true
  } catch {
    // No managed working copy has been created yet.
  }
  return {
    available: true,
    initialized,
    persisted: persisted ?? false,
    usage: estimate.usage,
    quota: estimate.quota,
  }
}

function supportsOpfs(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.storage?.getDirectory === 'function'
  )
}

async function getOpfsRoot(): Promise<FileSystemDirectoryHandle> {
  if (!supportsOpfs())
    throw new Error('当前浏览器不支持 Origin Private File System')
  return navigator.storage.getDirectory()
}

function createOperationId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `operation-${Date.now()}-${Math.random().toString(36).slice(2)}`
  )
}

function parseOperationIntent(value: unknown): OpfsOperationIntent | null {
  if (!isRecord(value) || typeof value.operationId !== 'string') return null
  if (
    value.type === 'write' &&
    typeof value.path === 'string' &&
    typeof value.stagePath === 'string'
  ) {
    return {
      operationId: value.operationId,
      type: 'write',
      path: value.path,
      stagePath: value.stagePath,
      mutation: parseStoredMutation(value.mutation) ?? {
        origin: value.trackLocalChange === false
          ? 'remote-download'
          : 'user',
      },
    }
  }
  if (value.type === 'mkdir' && typeof value.path === 'string') {
    return {
      operationId: value.operationId,
      type: value.type,
      path: value.path,
    }
  }
  if (value.type === 'remove' && typeof value.path === 'string') {
    return {
      operationId: value.operationId,
      type: 'remove',
      path: value.path,
      filePaths: stringArray(value.filePaths) ?? [value.path],
      mutation: parseStoredMutation(value.mutation) ?? { origin: 'user' },
    }
  }
  if (
    value.type === 'rename' &&
    typeof value.oldPath === 'string' &&
    typeof value.newPath === 'string'
  ) {
    return {
      operationId: value.operationId,
      type: 'rename',
      oldPath: value.oldPath,
      newPath: value.newPath,
      movedFiles: stringArray(value.movedFiles) ?? [value.oldPath],
      mutation: parseStoredMutation(value.mutation) ?? { origin: 'user' },
    }
  }
  return null
}

function mutationOf(options?: VaultMutationOptions): StoredMutation {
  return {
    origin: options?.origin ?? 'user',
    ...(options?.archiveChange
      ? { archiveChange: { ...options.archiveChange } }
      : {}),
  }
}

function parseStoredMutation(value: unknown): StoredMutation | null {
  if (!isRecord(value)) return null
  if (
    value.origin !== 'user' &&
    value.origin !== 'remote-download' &&
    value.origin !== 'metadata-cache'
  ) return null
  const archive = value.archiveChange
  if (archive === undefined) return {
    origin: value.origin,
    ...(typeof value.destination === 'string' ? { destination: value.destination } : {}),
  }
  if (
    !isRecord(archive) ||
    typeof archive.root !== 'string' ||
    typeof archive.headHash !== 'string' ||
    !Number.isInteger(archive.generation)
  ) return null
  return {
    origin: value.origin,
    archiveChange: {
      root: archive.root,
      headHash: archive.headHash,
      generation: archive.generation as number,
    },
  }
}

function compareEntries(left: VaultEntry, right: VaultEntry): number {
  if (left.kind !== right.kind) return left.kind === 'folder' ? -1 : 1
  return left.name.localeCompare(right.name)
}

function compareScannedEntries(
  left: ScannedVaultEntry,
  right: ScannedVaultEntry,
): number {
  return compareEntries(left, right)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringArray(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
    ? value
    : null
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
