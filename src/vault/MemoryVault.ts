// ---- MemoryVault：语义参考实现（Node 测试 / 无头 E2E / 演示） ----

import {
  basename,
  dirname,
  isValidName,
  Vault,
  type FileStat,
  type VaultCapabilities,
  type VaultEntry,
} from './vault.ts'

let nextMemoryVaultId = 1

export class MemoryVault extends Vault {
  readonly cacheKey: string
  readonly capabilities: VaultCapabilities = { watch: false }
  private folders = new Set<string>([''])
  private files = new Map<string, { content: Uint8Array; mtime: number }>()

  constructor(
    seed?: Record<string, string>,
    cacheKey = `memory:${nextMemoryVaultId++}`,
  ) {
    super()
    this.cacheKey = cacheKey
    if (!seed) return
    for (const [path, content] of Object.entries(seed)) {
      let dir = dirname(path)
      const missing: string[] = []
      while (dir !== '' && !this.folders.has(dir)) {
        missing.unshift(dir)
        dir = dirname(dir)
      }
      for (const d of missing) this.folders.add(d)
      this.files.set(path, {
        content: new TextEncoder().encode(content),
        mtime: Date.now(),
      })
    }
  }

  async list(dirPath: string): Promise<VaultEntry[]> {
    if (!this.folders.has(dirPath)) throw new Error(`目录不存在: "${dirPath}"`)
    const folders: VaultEntry[] = []
    const files: VaultEntry[] = []
    for (const f of this.folders) {
      if (f !== '' && dirname(f) === dirPath) {
        folders.push({ name: basename(f), path: f, kind: 'folder' })
      }
    }
    for (const p of this.files.keys()) {
      if (dirname(p) === dirPath) {
        files.push({ name: basename(p), path: p, kind: 'file' })
      }
    }
    const byName = (a: VaultEntry, b: VaultEntry) =>
      a.name.localeCompare(b.name)
    folders.sort(byName)
    files.sort(byName)
    return [...folders, ...files]
  }

  async read(path: string): Promise<string> {
    const file = this.files.get(path)
    if (!file) throw new Error(`文件不存在: "${path}"`)
    return new TextDecoder().decode(file.content)
  }

  async readBinary(path: string): Promise<Uint8Array> {
    const file = this.files.get(path)
    if (!file) throw new Error(`文件不存在: "${path}"`)
    return file.content.slice()
  }

  async write(path: string, content: string): Promise<void> {
    await this.writeBytes(path, new TextEncoder().encode(content))
  }

  async writeBinary(path: string, content: Uint8Array): Promise<void> {
    await this.writeBytes(path, content)
  }

  private async writeBytes(path: string, content: Uint8Array): Promise<void> {
    if (!isValidName(basename(path)))
      throw new Error(`非法名称: "${basename(path)}"`)
    if (!this.folders.has(dirname(path)))
      throw new Error(`父目录不存在: "${dirname(path)}"`)
    if (this.folders.has(path)) throw new Error(`已存在同名文件夹: "${path}"`)
    const existed = this.files.has(path)
    this.files.set(path, { content: content.slice(), mtime: Date.now() })
    this.trigger(existed ? 'modify' : 'create', path)
  }

  async stat(path: string): Promise<FileStat | null> {
    if (this.folders.has(path)) return { kind: 'folder', mtime: 0, size: 0 }
    const file = this.files.get(path)
    if (!file) return null
    return { kind: 'file', mtime: file.mtime, size: file.content.byteLength }
  }

  async mkdir(path: string): Promise<void> {
    if (!isValidName(basename(path)))
      throw new Error(`非法名称: "${basename(path)}"`)
    if (!this.folders.has(dirname(path)))
      throw new Error(`父目录不存在: "${dirname(path)}"`)
    if (this.folders.has(path) || this.files.has(path))
      throw new Error(`已存在: "${path}"`)
    this.folders.add(path)
    this.trigger('create', path)
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    if (!isValidName(basename(newPath)))
      throw new Error(`非法名称: "${basename(newPath)}"`)
    if (this.folders.has(newPath) || this.files.has(newPath))
      throw new Error(`目标已存在: "${newPath}"`)
    if (!this.folders.has(dirname(newPath)))
      throw new Error(`父目录不存在: "${dirname(newPath)}"`)
    const file = this.files.get(oldPath)
    if (file) {
      this.files.delete(oldPath)
      this.files.set(newPath, { ...file, mtime: Date.now() })
      this.trigger('rename', oldPath, newPath)
      return
    }
    if (this.folders.has(oldPath)) {
      const prefix = `${oldPath}/`
      for (const f of [...this.folders]) {
        if (f === oldPath || f.startsWith(prefix)) {
          this.folders.delete(f)
          this.folders.add(newPath + f.slice(oldPath.length))
        }
      }
      for (const p of [...this.files.keys()]) {
        if (p.startsWith(prefix)) {
          const v = this.files.get(p)!
          this.files.delete(p)
          this.files.set(newPath + p.slice(oldPath.length), v)
        }
      }
      this.trigger('rename', oldPath, newPath)
      return
    }
    throw new Error(`源不存在: "${oldPath}"`)
  }

  async remove(path: string): Promise<void> {
    if (path === '') throw new Error('不能删除根目录')
    if (this.files.delete(path)) {
      this.trigger('delete', path)
      return
    }
    if (this.folders.has(path)) {
      const prefix = `${path}/`
      for (const f of [...this.folders]) {
        if (f === path || f.startsWith(prefix)) this.folders.delete(f)
      }
      for (const p of [...this.files.keys()]) {
        if (p.startsWith(prefix)) this.files.delete(p)
      }
      this.trigger('delete', path)
      return
    }
    throw new Error(`路径不存在: "${path}"`)
  }
}
