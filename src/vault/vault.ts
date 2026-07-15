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
}

export interface VaultCapabilities {
  watch: boolean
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
  abstract readonly capabilities: VaultCapabilities
  /** 只列一层；文件夹在前、文件在后，各自按名称排序 */
  abstract list(dirPath: string): Promise<VaultEntry[]>
  /** 文件不存在时 reject */
  abstract read(path: string): Promise<string>
  /** 文件不存在时 reject；用于图片等二进制预览 */
  abstract readBinary(path: string): Promise<Uint8Array>
  /** 文件不存在则创建（父目录必须已存在） */
  abstract write(path: string, content: string): Promise<void>
  /** 不存在返回 null */
  abstract stat(path: string): Promise<FileStat | null>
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
