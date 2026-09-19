import { Events } from '../events.ts'
import { hashText } from '../lib/hash.ts'
import {
  dirname,
  type FileStat,
  type ScannedVaultEntry,
  type VaultAdapter,
  type VaultCapabilities,
  type VaultDirectoryBatch,
  type VaultEntry,
  type VaultEvents,
  type VaultMutationOptions,
  type VaultScanOptions,
  type VaultTreeEntry,
} from './adapters/VaultAdapter.ts'
import {
  createVaultPathFilter,
  DEFAULT_FILE_EXCLUDE_PATTERNS,
  normalizeFileExcludePatterns,
} from './config.ts'
import { scanFileTree } from './scanFileTree.ts'

const SCAN_CONCURRENCY = 8
const RENAME_ECHO_WINDOW_MS = 2_000
const fallbackTextWriteLocks = new Map<string, Promise<void>>()

export interface VaultTextSnapshot {
  content: string
  contentHash: string
}

export class VaultWriteConflictError extends Error {
  readonly path: string
  readonly expectedContentHash: string
  readonly actualContentHash: string | null

  constructor(
    path: string,
    expectedContentHash: string,
    actualContentHash: string | null,
  ) {
    super(`文件已被其他程序修改：${path}`)
    this.name = 'VaultWriteConflictError'
    this.path = path
    this.expectedContentHash = expectedContentHash
    this.actualContentHash = actualContentHash
  }
}

interface RenameGuard {
  oldPath: string
  newPath: string
  active: boolean
  expiresAt: number
}

export interface VaultFileNode extends VaultTreeEntry {
  readonly kind: 'file'
  parent: VaultFolderNode
}

export interface VaultFolderNode extends VaultTreeEntry {
  readonly kind: 'folder'
  parent: VaultFolderNode | null
  children: VaultNode[]
}

export type VaultNode = VaultFileNode | VaultFolderNode

export interface VaultRootNode extends VaultFolderNode {
  readonly name: ''
  readonly path: ''
  parent: null
}

/** The App-owned Vault aggregate composed around a storage adapter. */
export class Vault extends Events<VaultEvents> {
  readonly adapter: VaultAdapter
  readonly fileMap = new Map<string, VaultNode>()
  readonly root: VaultRootNode
  private adapterUnsubscribers: Array<() => void> = []
  private treeQueue: Promise<void> = Promise.resolve()
  private rebuildPending: Promise<void> | null = null
  private rebuildRequested = false
  private backgroundScanning = true
  private excludePatterns: string[] = [...DEFAULT_FILE_EXCLUDE_PATTERNS]
  private pathFilter = createVaultPathFilter(this.excludePatterns)
  private renameGuards: RenameGuard[] = []
  private initialized = false
  private disposed = false

  constructor(adapter: VaultAdapter) {
    super()
    this.adapter = adapter
    this.root = {
      kind: 'folder',
      name: '',
      path: '',
      stat: { kind: 'folder', mtime: 0, size: 0 },
      parent: null,
      children: [],
    }
    this.fileMap.set('', this.root)
  }

  get cacheKey(): string {
    return this.adapter.cacheKey
  }

  get capabilities(): VaultCapabilities {
    return this.adapter.capabilities
  }

  getFileTreeStatus() {
    return this.adapter.getFileTreeStatus()
  }

  isFileDownloaded(path: string): boolean {
    const entry = this.getEntry(path)
    return entry !== null && entry.stat.availability !== 'remote'
  }

  /** Refresh the remote catalog when supported; always retain a usable local tree. */
  async refreshFileTree(): Promise<void> {
    try {
      await this.adapter.refreshFileTreeSource()
    } finally {
      await this.rebuild()
    }
  }

  get files(): ReadonlyMap<string, ScannedVaultEntry> {
    return this.adapter.files
  }

  get watchers(): ReadonlyMap<string, number> {
    return this.adapter.watchers
  }

  async initialize(): Promise<void> {
    if (this.initialized) throw new Error('Vault 已经初始化')
    this.initialized = true
    this.disposed = false
    this.adapterUnsubscribers = [
      this.adapter.on('create', (path) => this.handleChange('create', path)),
      this.adapter.on('modify', (path) => this.handleChange('modify', path)),
      this.adapter.on('delete', (path) => this.handleChange('delete', path)),
      this.adapter.on('rename', (oldPath, newPath) =>
        this.handleRename(oldPath, newPath),
      ),
      this.adapter.on('rescan', () => this.handleRescan()),
    ]
    await this.rebuild()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.adapterUnsubscribers.splice(0).forEach((unsubscribe) => unsubscribe())
    this.adapter.files.clear()
    this.adapter.watchers.clear()
    this.fileMap.clear()
    this.root.children = []
    this.fileMap.set('', this.root)
    this.renameGuards = []
    this.initialized = false
  }

  setBackgroundScanning(enabled: boolean): void {
    if (this.backgroundScanning === enabled) return
    this.backgroundScanning = enabled
    if (enabled && this.initialized) void this.rebuild()
  }

  setExcludePatterns(patterns: readonly string[]): void {
    const next = normalizeFileExcludePatterns(patterns)
    if (
      next.length === this.excludePatterns.length &&
      next.every((pattern, index) => pattern === this.excludePatterns[index])
    )
      return
    this.excludePatterns = next
    this.pathFilter = createVaultPathFilter(next)
    if (this.initialized) void this.rebuild()
  }

  isPathVisible(path: string): boolean {
    return this.pathFilter(path)
  }

  async whenReady(): Promise<void> {
    await this.treeQueue
  }

  async whenSettled(): Promise<void> {
    let pending: Promise<void>
    do { pending = this.treeQueue; await pending } while (pending !== this.treeQueue)
  }

  rebuild(): Promise<void> {
    if (!this.initialized || this.disposed) return Promise.resolve()
    this.rebuildRequested = true
    if (this.rebuildPending) return this.rebuildPending
    const rebuild = this.treeQueue.then(async () => {
      do {
        this.rebuildRequested = false
        await this.readFileTree()
      } while (this.rebuildRequested && !this.disposed)
    }).finally(() => { this.rebuildPending = null })
    this.rebuildPending = rebuild
    this.treeQueue = rebuild.catch((error) => {
      console.error('Vault file tree refresh failed:', error)
    })
    return rebuild
  }

  watchFile(path: string): () => void {
    return this.adapter.watchFile(path)
  }

  getRoot(): VaultRootNode {
    return this.root
  }

  getEntry(path: string): VaultNode | null {
    return this.fileMap.get(path) ?? null
  }

  getChildren(path: string): readonly VaultNode[] {
    const entry = this.fileMap.get(path)
    return entry?.kind === 'folder' ? entry.children : []
  }

  getAllLoadedFiles(): VaultNode[] {
    return [...this.fileMap.values()].filter((entry) => entry.path !== '')
  }

  getFiles(): VaultFileNode[] {
    return this.getAllLoadedFiles().filter(
      (entry): entry is VaultFileNode => entry.kind === 'file',
    )
  }

  getMarkdownFiles(): VaultFileNode[] {
    return this.getFiles().filter((entry) =>
      entry.path.toLowerCase().endsWith('.md'),
    )
  }

  getFolders(): VaultFolderNode[] {
    return this.getAllLoadedFiles().filter(
      (entry): entry is VaultFolderNode => entry.kind === 'folder',
    )
  }

  list(path: string): Promise<VaultEntry[]> {
    return this.adapter.list(path)
  }

  read(path: string): Promise<string> {
    return this.adapter.read(path)
  }

  async readTextSnapshot(path: string): Promise<VaultTextSnapshot> {
    const content = await this.adapter.read(path)
    return { content, contentHash: await hashText(content) }
  }

  readBinary(path: string): Promise<Uint8Array> {
    return this.adapter.readBinary(path)
  }

  async write(
    path: string,
    content: string,
    options?: VaultMutationOptions,
  ): Promise<void> {
    await this.withTextWriteLock(path, async () => {
      if (options?.expectedContentHash !== undefined) {
        let actualContentHash: string | null = null
        try {
          actualContentHash = (await this.readTextSnapshot(path)).contentHash
        } catch {
          // A deleted file is also a version conflict; the editor chooses the
          // user-facing message after its explicit existence check.
        }
        if (actualContentHash !== options.expectedContentHash) {
          throw new VaultWriteConflictError(
            path,
            options.expectedContentHash,
            actualContentHash,
          )
        }
      }
      await this.adapter.write(path, content, options)
    })
    if (this.initialized) await this.refreshChangedFile(path)
  }

  async writeText(
    path: string,
    content: string,
    options?: VaultMutationOptions,
  ): Promise<string> {
    const contentHash = options?.contentHash ?? await hashText(content)
    await this.write(path, content, { ...options, contentHash })
    return contentHash
  }

  async writeBinary(
    path: string,
    content: Uint8Array,
    options?: VaultMutationOptions,
  ): Promise<void> {
    await this.adapter.writeBinary(path, content, options)
    if (this.initialized) await this.refreshChangedFile(path)
  }

  stat(path: string): Promise<FileStat | null> {
    return this.adapter.stat(path)
  }

  scanAll(options?: VaultScanOptions): Promise<VaultDirectoryBatch[]> {
    return this.adapter.scanAll
      ? this.adapter.scanAll(options)
      : Promise.reject(new Error('Adapter does not provide scanAll'))
  }

  startWatching(): (() => void) | null {
    return this.adapter.startWatching()
  }

  async mkdir(path: string, options?: VaultMutationOptions): Promise<void> {
    await this.adapter.mkdir(path, options)
    if (this.initialized && this.isPathVisible(path)) await this.rebuild()
  }

  async rename(
    oldPath: string,
    newPath: string,
    options?: VaultMutationOptions,
  ): Promise<void> {
    const guard: RenameGuard = {
      oldPath,
      newPath,
      active: true,
      expiresAt: Number.POSITIVE_INFINITY,
    }
    this.renameGuards.push(guard)
    try {
      await this.adapter.rename(oldPath, newPath, options)
      if (this.initialized) await this.rebuild()
    } catch (error) {
      this.renameGuards = this.renameGuards.filter((value) => value !== guard)
      throw error
    }
    guard.active = false
    guard.expiresAt = Date.now() + RENAME_ECHO_WINDOW_MS
    if (
      !this.disposed &&
      (this.isPathVisible(oldPath) || this.isPathVisible(newPath))
    )
      this.trigger('rename', oldPath, newPath)
  }

  async remove(path: string, options?: VaultMutationOptions): Promise<void> {
    await this.adapter.remove(path, options)
    if (this.initialized && this.isPathVisible(path)) await this.rebuild()
  }

  private handleChange(
    type: 'create' | 'modify' | 'delete',
    path: string,
  ): void {
    if (!this.isPathVisible(path)) return
    if (this.isRenameChangeEcho(type, path)) return
    const rebuild = type === 'modify' ? this.refreshChangedFile(path) : this.rebuild()
    if (!this.disposed && this.isPathVisible(path)) this.trigger(type, path)
    void rebuild.catch(() => {})
  }

  /** Content writes retain tree nodes and only stat the affected file. */
  private refreshChangedFile(path: string): Promise<void> {
    if (!this.initialized || this.disposed || !this.isPathVisible(path)) return Promise.resolve()
    const previous = this.fileMap.get(path)
    if (!previous || previous.kind !== 'file') return this.rebuild()
    const refresh = this.treeQueue.then(async () => {
      const stat = await this.adapter.stat(path)
      if (this.disposed) return
      const current = this.fileMap.get(path)
      if (!stat || stat.kind !== 'file' || !current || current.kind !== 'file') {
        // Structural changes need reconciliation; don't wait on our own queue.
        void this.rebuild().catch(() => {})
        return
      }
      if (!sameFileStat(current.stat, stat)) {
        Object.assign(current, { stat })
        this.adapter.files.set(path, { name: current.name, path, kind: 'file', stat })
        this.trigger('entry-change', [path])
      }
    })
    this.treeQueue = refresh.catch(error => console.error('File stat refresh failed:', error))
    return refresh
  }

  private handleRename(oldPath: string, newPath: string): void {
    if (this.isRenameEcho(oldPath, newPath)) return
    const rebuild = this.rebuild()
    if (
      !this.disposed &&
      (this.isPathVisible(oldPath) || this.isPathVisible(newPath))
    )
      this.trigger('rename', oldPath, newPath)
    void rebuild.catch(() => {})
  }

  private handleRescan(): void {
    this.pruneRenameGuards()
    if (this.renameGuards.some((guard) => guard.active)) return
    const rebuild = this.rebuild()
    if (!this.disposed) this.trigger('rescan')
    void rebuild.catch(() => {})
  }

  private withTextWriteLock<T>(
    path: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const key = JSON.stringify([this.cacheKey, path])
    const locks = globalThis.navigator?.locks
    if (locks) return locks.request(`cnote:text-write:${key}`, operation)

    const previous = fallbackTextWriteLocks.get(key) ?? Promise.resolve()
    const pending = previous.catch(() => {}).then(operation)
    const tracked = pending.then(() => undefined, () => undefined)
    fallbackTextWriteLocks.set(key, tracked)
    return pending.finally(() => {
      if (fallbackTextWriteLocks.get(key) === tracked)
        fallbackTextWriteLocks.delete(key)
    })
  }

  private isRenameChangeEcho(
    type: 'create' | 'modify' | 'delete',
    path: string,
  ): boolean {
    this.pruneRenameGuards()
    return this.renameGuards.some((guard) => {
      if (!guard.active) return false
      if (type === 'delete') return isSameOrChildPath(path, guard.oldPath)
      return isSameOrChildPath(path, guard.newPath)
    })
  }

  private isRenameEcho(oldPath: string, newPath: string): boolean {
    this.pruneRenameGuards()
    return this.renameGuards.some(
      (guard) => guard.oldPath === oldPath && guard.newPath === newPath,
    )
  }

  private pruneRenameGuards(): void {
    const now = Date.now()
    this.renameGuards = this.renameGuards.filter(
      (guard) => guard.active || guard.expiresAt > now,
    )
  }

  private async readFileTree(): Promise<void> {
    if (this.disposed) return
    const batches = this.adapter.scanAll
      ? await this.adapter.scanAll({
          concurrency: SCAN_CONCURRENCY,
          include: (entry) => this.pathFilter(entry.path),
        })
      : await scanFileTree(this.adapter, {
          concurrency: SCAN_CONCURRENCY,
          include: (entry) => this.pathFilter(entry.path),
          onDirectory: () => {},
        })
    if (this.disposed) return
    const entries = batches.flatMap((batch) => batch.entries)
    const changes = detectTreeChanges(this.fileMap, entries)
    this.rebuildFileMap(entries)
    if (changes.directories.length > 0)
      this.trigger('structure-change', changes.directories)
    if (changes.entries.length > 0)
      this.trigger('entry-change', changes.entries)
    this.trigger('resolved')
  }

  private rebuildFileMap(entries: readonly ScannedVaultEntry[]): void {
    const next = new Map<string, VaultNode>([['', this.root]])
    this.root.children = []
    for (const entry of entries) {
      if (entry.kind === 'folder') {
        next.set(entry.path, {
          ...entry,
          kind: 'folder',
          parent: this.root,
          children: [],
        })
      } else {
        next.set(entry.path, { ...entry, kind: 'file', parent: this.root })
      }
    }
    for (const entry of next.values()) {
      if (entry.path === '') continue
      const parent = next.get(dirname(entry.path))
      if (!parent || parent.kind !== 'folder') continue
      entry.parent = parent
      parent.children.push(entry)
    }
    for (const entry of next.values()) {
      if (entry.kind === 'folder') entry.children.sort(compareNodes)
    }
    this.fileMap.clear()
    for (const [path, entry] of next) this.fileMap.set(path, entry)
    this.adapter.files.clear()
    for (const entry of entries) this.adapter.files.set(entry.path, entry)
  }
}

function compareNodes(left: VaultNode, right: VaultNode): number {
  if (left.kind !== right.kind) return left.kind === 'folder' ? -1 : 1
  return left.name.localeCompare(right.name)
}

function isSameOrChildPath(path: string, parentPath: string): boolean {
  return path === parentPath || path.startsWith(`${parentPath}/`)
}

function detectTreeChanges(
  current: ReadonlyMap<string, VaultNode>,
  entries: readonly ScannedVaultEntry[],
): { directories: string[]; entries: string[] } {
  const next = new Map(entries.map((entry) => [entry.path, entry]))
  const directories = new Set<string>()
  const changedEntries: string[] = []

  for (const entry of entries) {
    const previous = current.get(entry.path)
    if (!previous || previous.kind !== entry.kind) {
      directories.add(dirname(entry.path))
      continue
    }
    if (!sameFileStat(previous.stat, entry.stat))
      changedEntries.push(entry.path)
  }

  for (const [path] of current) {
    if (path !== '' && !next.has(path)) directories.add(dirname(path))
  }

  return {
    directories: [...directories].sort(),
    entries: changedEntries.sort(),
  }
}

function sameFileStat(left: FileStat, right: FileStat): boolean {
  return left.kind === right.kind &&
    left.mtime === right.mtime &&
    left.size === right.size &&
    left.availability === right.availability &&
    left.sourceRevision === right.sourceRevision
}
