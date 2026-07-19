import { Events } from '../events.ts'
import {
  dirname,
  type FileStat,
  type Vault,
  type VaultEntry,
} from './vault.ts'

export interface IndexedVaultEntry extends VaultEntry {
  stat: FileStat
}

type VaultIndexEvents = {
  change: (dirs: readonly string[]) => void
  resolved: () => void
}

/** Vault 目录结构的唯一内存索引，供文件树和 MetadataCache 共同消费。 */
export class VaultIndex extends Events<VaultIndexEvents> {
  private vault: Vault | null = null
  private entries = new Map<string, IndexedVaultEntry>()
  private children = new Map<string, IndexedVaultEntry[]>()
  private unsubscribers: Array<() => void> = []
  private scanPromise: Promise<void> | null = null
  private generation = 0
  private ready = false

  setVault(vault: Vault | null): void {
    this.generation++
    this.unsubscribers.splice(0).forEach((unsubscribe) => unsubscribe())
    this.vault = vault
    this.entries.clear()
    this.children.clear()
    this.scanPromise = null
    this.ready = false
    if (!vault) return
    const refreshParent = (path: string) => {
      if (this.ready)
        void this.refreshDirs([dirname(path)]).catch(() => {})
    }
    this.unsubscribers = [
      vault.on('create', refreshParent),
      vault.on('delete', refreshParent),
      vault.on('rename', (oldPath, newPath) => {
        if (this.ready) {
          void this.refreshDirs([
            dirname(oldPath),
            dirname(newPath),
          ]).catch(() => {})
        }
      }),
      vault.on('modify', (path) => {
        if (this.ready) void this.refreshStat(path).catch(() => {})
      }),
    ]
  }

  dispose(): void {
    this.setVault(null)
  }

  isReady(): boolean {
    return this.ready
  }

  ensureReady(): Promise<void> {
    if (this.ready) return Promise.resolve()
    return this.rebuild()
  }

  rebuild(): Promise<void> {
    if (this.scanPromise) return this.scanPromise
    const vault = this.vault
    if (!vault) return Promise.resolve()
    const generation = this.generation
    const scan = this.scan(vault, generation)
    this.scanPromise = scan
    void scan.then(
      () => {
        if (this.scanPromise === scan) this.scanPromise = null
      },
      () => {
        if (this.scanPromise === scan) this.scanPromise = null
      },
    )
    return scan
  }

  getEntries(): IndexedVaultEntry[] {
    return [...this.entries.values()]
  }

  getChildren(dir: string): readonly IndexedVaultEntry[] {
    return this.children.get(dir) ?? []
  }

  getStat(path: string): FileStat | null {
    return this.entries.get(path)?.stat ?? null
  }

  async refreshDirs(dirs: Iterable<string>): Promise<void> {
    const vault = this.vault
    if (!vault) return
    if (!this.ready) {
      await this.ensureReady()
      return
    }
    const changed = [...new Set(dirs)]
    for (const dir of changed) await this.refreshDir(vault, dir)
    this.trigger('change', changed)
  }

  private async scan(vault: Vault, generation: number): Promise<void> {
    const entries = new Map<string, IndexedVaultEntry>()
    const children = new Map<string, IndexedVaultEntry[]>()
    const walk = async (dir: string): Promise<void> => {
      const listed = (await vault.list(dir)).filter(
        (entry) => !entry.name.startsWith('.'),
      )
      const indexed: IndexedVaultEntry[] = []
      for (const entry of listed) {
        const stat = entry.kind === 'folder'
          ? { kind: 'folder' as const, mtime: 0, size: 0 }
          : await vault.stat(entry.path)
        if (!stat) continue
        const value = { ...entry, stat }
        entries.set(entry.path, value)
        indexed.push(value)
        if (entry.kind === 'folder') await walk(entry.path)
      }
      children.set(dir, indexed)
    }
    await walk('')
    if (generation !== this.generation || vault !== this.vault) return
    this.entries = entries
    this.children = children
    this.ready = true
    this.trigger('resolved')
    this.trigger('change', [''])
  }

  private async refreshDir(vault: Vault, dir: string): Promise<void> {
    let listed: VaultEntry[]
    try {
      listed = (await vault.list(dir)).filter((entry) => !entry.name.startsWith('.'))
    } catch {
      this.removeSubtree(dir)
      return
    }
    const previous = new Set((this.children.get(dir) ?? []).map((entry) => entry.path))
    const next: IndexedVaultEntry[] = []
    for (const entry of listed) {
      previous.delete(entry.path)
      const stat = entry.kind === 'folder'
        ? { kind: 'folder' as const, mtime: 0, size: 0 }
        : await vault.stat(entry.path)
      if (!stat) continue
      const indexed = { ...entry, stat }
      this.entries.set(entry.path, indexed)
      next.push(indexed)
      if (entry.kind === 'folder' && !this.children.has(entry.path))
        this.children.set(entry.path, [])
    }
    for (const removed of previous) this.removeSubtree(removed)
    this.children.set(dir, next)
  }

  private async refreshStat(path: string): Promise<void> {
    const vault = this.vault
    const current = this.entries.get(path)
    if (!vault || !current) return
    const stat = await vault.stat(path)
    if (!stat) return
    const updated = { ...current, stat }
    this.entries.set(path, updated)
    const siblings = this.children.get(dirname(path))
    if (siblings) {
      const index = siblings.findIndex((entry) => entry.path === path)
      if (index >= 0) siblings[index] = updated
    }
    this.trigger('change', [dirname(path)])
  }

  private removeSubtree(path: string): void {
    const prefix = `${path}/`
    for (const key of [...this.entries.keys()]) {
      if (key === path || key.startsWith(prefix)) this.entries.delete(key)
    }
    for (const key of [...this.children.keys()]) {
      if (key === path || key.startsWith(prefix)) this.children.delete(key)
    }
  }
}
