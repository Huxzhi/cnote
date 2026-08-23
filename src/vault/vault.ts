import { Events } from '../events.ts'
import {
  dirname,
  type FileStat,
  type ScannedVaultEntry,
  type VaultAdapter,
  type VaultCapabilities,
  type VaultDirectoryBatch,
  type VaultEntry,
  type VaultEvents,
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
  private backgroundScanning = true
  private excludePatterns: string[] = [...DEFAULT_FILE_EXCLUDE_PATTERNS]
  private pathFilter = createVaultPathFilter(this.excludePatterns)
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
    await this.treeQueue
  }

  rebuild(): Promise<void> {
    if (!this.initialized || this.disposed) return Promise.resolve()
    const rebuild = this.treeQueue.then(() => this.readFileTree())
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

  readBinary(path: string): Promise<Uint8Array> {
    return this.adapter.readBinary(path)
  }

  async write(path: string, content: string): Promise<void> {
    await this.adapter.write(path, content)
    if (this.initialized) await this.rebuild()
  }

  async writeBinary(path: string, content: Uint8Array): Promise<void> {
    await this.adapter.writeBinary(path, content)
    if (this.initialized) await this.rebuild()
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

  async mkdir(path: string): Promise<void> {
    await this.adapter.mkdir(path)
    if (this.initialized) await this.rebuild()
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    await this.adapter.rename(oldPath, newPath)
    if (this.initialized) await this.rebuild()
  }

  async remove(path: string): Promise<void> {
    await this.adapter.remove(path)
    if (this.initialized) await this.rebuild()
  }

  private handleChange(
    type: 'create' | 'modify' | 'delete',
    path: string,
  ): void {
    const rebuild = this.rebuild()
    if (!this.disposed && this.isPathVisible(path)) this.trigger(type, path)
    void rebuild.catch(() => {})
  }

  private handleRename(oldPath: string, newPath: string): void {
    const rebuild = this.rebuild()
    if (
      !this.disposed &&
      (this.isPathVisible(oldPath) || this.isPathVisible(newPath))
    )
      this.trigger('rename', oldPath, newPath)
    void rebuild.catch(() => {})
  }

  private handleRescan(): void {
    const rebuild = this.rebuild()
    if (!this.disposed) this.trigger('rescan')
    void rebuild.catch(() => {})
  }

  private async readFileTree(): Promise<void> {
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
    this.rebuildFileMap(batches.flatMap((batch) => batch.entries))
    this.trigger('structure-change', [''])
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
