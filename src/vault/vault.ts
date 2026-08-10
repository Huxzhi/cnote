import { Events } from '../events.ts'

// =====================================================================
// Vault — 文件存储抽象。路径为相对 vault 根的 POSIX 风格字符串，'' 表示根。
// 接口全异步、list 只列一层（惰性契约：将来的 WebDAV 后端不需要全量遍历）。
// =====================================================================

export interface VaultEntry {
  name: string
  path: string
  kind: 'file' | 'folder'
}

export interface FileStat {
  kind: 'file' | 'folder'
  mtime: number
  size: number
  /** WebDAV ETag, Git blob SHA, or another backend-native file revision. */
  sourceRevision?: string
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
  /** Backend can reject a write when an expected remote revision changed. */
  conditionalWrite?: boolean
}

export type VaultEvents = {
  /** 文件或文件夹创建 */
  create: (path: string) => void
  /** 已存在文件的内容写入 */
  modify: (path: string) => void
  delete: (path: string) => void
  rename: (oldPath: string, newPath: string) => void
}

export abstract class Vault extends Events<VaultEvents> {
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
  /** Binary counterpart used by sync adapters for attachments. */
  abstract writeBinary(path: string, content: Uint8Array): Promise<void>
  /** 不存在返回 null */
  abstract stat(path: string): Promise<FileStat | null>
  /**
   * Optional optimized full traversal. Remote adapters can return their repository
   * manifest here; local adapters can retain directory handles and avoid N+1 stat().
   */
  scanAll?(options?: VaultScanOptions): Promise<VaultDirectoryBatch[]>
  /** 父目录必须已存在；重名 reject */
  abstract mkdir(path: string): Promise<void>
  /** 文件与文件夹皆可；目标已存在时 reject */
  abstract rename(oldPath: string, newPath: string): Promise<void>
  /** 文件或文件夹（递归） */
  abstract remove(path: string): Promise<void>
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

/** .cnote belongs to the application runtime and is never part of file sync. */
export function isVaultInternalPath(path: string): boolean {
  return path === '.cnote' || path.startsWith('.cnote/')
}

/** A non-root user path representable by VaultRecord and the portable index. */
export function isPortableVaultPath(value: unknown): value is string {
  return typeof value === 'string' && value !== '' &&
    !isVaultInternalPath(value) && !value.split('/').includes('..')
}
