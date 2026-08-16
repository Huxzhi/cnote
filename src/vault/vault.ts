import { Events } from '../events.ts'
import type { VaultIndex } from './index/VaultIndex.ts'
import type { IndexedVaultEntry } from './index/vaultIndexState.ts'

// =====================================================================
// Vault — 文件存储抽象。路径为相对 vault 根的 POSIX 风格字符串，'' 表示根。
// 接口全异步、list 只列一层；Local 与 OPFS 适配器共享同一行为契约。
// =====================================================================

export interface VaultEntry {
  name: string
  path: string
  kind: 'file' | 'folder'
}

export interface FileIdentity {
  mtime: number
  size: number
  /** Optional adapter-native identity used to detect unchanged file content. */
  sourceRevision?: string
}

export interface FileStat extends FileIdentity {
  kind: 'file' | 'folder'
}

export interface ScannedVaultEntry extends VaultEntry {
  stat: FileStat
}

export interface VaultDirectoryBatch {
  dir: string
  entries: ScannedVaultEntry[]
}

export interface VaultScanOptions {
  /** Limits concurrent directory and file metadata operations. */
  concurrency?: number
  /** Lets the index exclude private implementation directories such as .cnote. */
  include?: (entry: VaultEntry) => boolean
  /** Called as each directory becomes available so consumers can render progressively. */
  onDirectory?: (batch: VaultDirectoryBatch) => void
}

export interface VaultCapabilities {
  watch: boolean
  /** Adapter can reject a write when its native revision changed. */
  conditionalWrite?: boolean
}

export type VaultObservedChange =
  | { type: 'create' | 'modify' | 'delete'; path: string }
  | { type: 'rename'; oldPath: string; newPath: string }
  | { type: 'rescan' }

export type VaultEvents = {
  /** 文件或文件夹创建 */
  create: (path: string) => void
  /** 已存在文件的内容写入 */
  modify: (path: string) => void
  delete: (path: string) => void
  rename: (oldPath: string, newPath: string) => void
  /** Native watcher could not identify an exact change; consumers must verify. */
  rescan: () => void
  /** Direct children, names, kinds, or ordering changed in these directories. */
  'structure-change': (dirs: readonly string[]) => void
  /** Existing indexed entries changed without changing directory membership. */
  'entry-change': (paths: readonly string[]) => void
  /** A full filesystem verification completed. */
  resolved: () => void
}

/**
 * Raw storage contract implemented by Local and OPFS adapters.
 * Application and plugin code consume the active Vault directly.
 */
export type VaultTreeEntry = Readonly<IndexedVaultEntry>

export interface VaultRoot {
  readonly kind: 'folder'
  readonly name: ''
  readonly path: ''
}

const ROOT: VaultRoot = Object.freeze({ kind: 'folder', name: '', path: '' })

/** Direct application-facing Vault implemented by Local and OPFS storage. */
export abstract class Vault extends Events<VaultEvents> {
  private runtimeIndex: VaultIndex | null = null
  private indexUnsubscribers: Array<() => void> = []
  /** Stable device-local identity used to isolate IndexedDB cache records. */
  abstract readonly cacheKey: string
  abstract readonly capabilities: VaultCapabilities
  /** 只列一层；文件夹在前、文件在后，各自按名称排序 */
  abstract list(dirPath: string): Promise<VaultEntry[]>
  /** 文件不存在时 reject */
  abstract read(path: string): Promise<string>
  /** 文件不存在时 reject；用于图片等二进制预览 */
  abstract readBinary(path: string): Promise<Uint8Array>
  /** 文件不存在则创建（父目录必须已存在） */
  abstract write(path: string, content: string): Promise<void>
  /** Binary counterpart used by attachments and non-text views. */
  abstract writeBinary(path: string, content: Uint8Array): Promise<void>
  /** 不存在返回 null */
  abstract stat(path: string): Promise<FileStat | null>
  /**
   * Optional optimized full traversal. Adapters can retain directory handles and
   * avoid an N+1 stat() walk.
   */
  scanAll?(options?: VaultScanOptions): Promise<VaultDirectoryBatch[]>
  /** Starts adapter-native external change observation when supported. */
  startWatching(): (() => void) | null {
    return null
  }
  /** 父目录必须已存在；重名 reject */
  abstract mkdir(path: string): Promise<void>
  /** 文件与文件夹皆可；目标已存在时 reject */
  abstract rename(oldPath: string, newPath: string): Promise<void>
  /** 文件或文件夹（递归） */
  abstract remove(path: string): Promise<void>

  attachIndex(index: VaultIndex): void {
    if (this.runtimeIndex === index) return
    this.detachIndex()
    this.runtimeIndex = index
    this.indexUnsubscribers = [
      index.on('structure-change', (dirs) =>
        this.trigger('structure-change', dirs)),
      index.on('entry-change', (paths) => this.trigger('entry-change', paths)),
      index.on('resolved', () => this.trigger('resolved')),
    ]
  }

  detachIndex(): void {
    this.indexUnsubscribers.splice(0).forEach((unsubscribe) => unsubscribe())
    this.runtimeIndex = null
  }

  getRoot(): VaultRoot {
    return ROOT
  }

  getEntry(path: string): VaultTreeEntry | null {
    return this.requireIndex().getEntry(path)
  }

  getChildren(path: string): readonly VaultTreeEntry[] {
    return this.requireIndex().getChildren(path)
  }

  getAllLoadedFiles(): VaultTreeEntry[] {
    return this.requireIndex().getEntries()
  }

  getFiles(): VaultTreeEntry[] {
    return this.requireIndex().getEntries().filter((entry) => entry.kind === 'file')
  }

  getMarkdownFiles(): VaultTreeEntry[] {
    return this.getFiles().filter((entry) =>
      entry.path.toLowerCase().endsWith('.md'))
  }

  getFolders(): VaultTreeEntry[] {
    return this.requireIndex().getEntries().filter((entry) =>
      entry.kind === 'folder')
  }

  getContentHash(path: string): string | null {
    return this.requireIndex().getContentHash(path)
  }

  async whenReady(): Promise<void> {
    await this.requireIndex().ensureReady()
  }

  async whenSettled(): Promise<void> {
    await this.requireIndex().whenSettled()
  }

  rebuild(): Promise<void> {
    return this.requireIndex().rebuild()
  }

  private requireIndex(): VaultIndex {
    if (!this.runtimeIndex) throw new Error('Vault index is not attached')
    return this.runtimeIndex
  }

  protected publishObservedChanges(
    changes: readonly VaultObservedChange[],
  ): void {
    for (const change of changes) {
      switch (change.type) {
        case 'create':
        case 'modify':
        case 'delete':
          this.trigger(change.type, change.path)
          break
        case 'rename':
          this.trigger('rename', change.oldPath, change.newPath)
          break
        case 'rescan':
          this.trigger('rescan')
          break
      }
    }
  }
}

// ---- 路径工具 ----

export function isValidName(name: string): boolean {
  return name.length > 0 && name !== '.' && name !== '..' && !name.includes('/')
}

export function joinPath(dir: string, name: string): string {
  return dir === '' ? name : `${dir}/${name}`
}

export function dirname(path: string): string {
  const i = path.lastIndexOf('/')
  return i === -1 ? '' : path.slice(0, i)
}

export function basename(path: string): string {
  const i = path.lastIndexOf('/')
  return i === -1 ? path : path.slice(i + 1)
}

export function splitPath(path: string): string[] {
  return path === '' ? [] : path.split('/')
}

/** .cnote belongs to the application runtime rather than the user's file tree. */
export function isVaultInternalPath(path: string): boolean {
  return path === '.cnote' || path.startsWith('.cnote/')
}

/** A normalized, non-root path belonging to the user's visible Vault content. */
export function isUserVaultPath(value: unknown): value is string {
  return typeof value === 'string' && value !== '' &&
    !isVaultInternalPath(value) && !value.split('/').includes('..')
}
