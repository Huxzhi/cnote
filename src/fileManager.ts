import { Component } from './components/Component.ts'
import type { ViewState } from './components/View.ts'
import type { VaultEntry } from './vault/adapters/VaultAdapter.ts'
import { basename, dirname, joinPath } from './vault/adapters/VaultAdapter.ts'
import type { Vault } from './vault/vault.ts'
import { PLACEHOLDER_VIEW_TYPE } from './workspace/model.ts'
import type { Workspace } from './workspace/workspace.ts'

/**
 * 文件打开与文件生命周期协调。
 * 打开具有 path 的文件时，FileManager 根据扩展名选择 view type，并优先复用
 * 当前可见的同类型、未固定且已保存的 leaf；明确传入 target 时在目标 leaf 中打开。
 * 当文件被重命名或删除时，FileManager会自动更新或关闭对应的leaf。
 *
 */
export class FileManager {
  private readonly workspace: Workspace
  private readonly vaultSubscriptions = new Component()
  private readonly pendingRenameDeletes = new Set<string>()
  private vault: Vault | null = null

  constructor(workspace: Workspace) {
    this.workspace = workspace
  }

  setVault(vault: Vault | null): void {
    this.vaultSubscriptions.unload()
    this.vault = vault
    if (!vault) return
    this.vaultSubscriptions.register(
      vault.on('rename', (oldPath, newPath) =>
        this.renameOpenLeaves(oldPath, newPath),
      ),
    )
    this.vaultSubscriptions.register(
      vault.on('delete', (path) => this.closeDeletedLeaves(path)),
    )
  }

  dispose(): void {
    this.vaultSubscriptions.unload()
    this.pendingRenameDeletes.clear()
    this.vault = null
  }

  /** Moves a Vault entry and lets Vault publish the resulting tree change. */
  async moveEntry(source: VaultEntry, targetDir: string): Promise<VaultEntry> {
    if (!canMoveEntry(source, targetDir))
      throw new Error(`Cannot move "${source.path}" to "${targetDir}"`)
    return this.renameEntry(source, joinPath(targetDir, source.name))
  }

  /** Renames or moves an entry; Vault events drive dependent runtime updates. */
  async renameEntry(source: VaultEntry, nextPath: string): Promise<VaultEntry> {
    const vault = this.requireVault()
    if (source.path === nextPath) return source
    this.beginRenameDeleteGuard(source.path)
    try {
      await vault.rename(source.path, nextPath)
    } finally {
      this.endRenameDeleteGuard(source.path)
    }
    return { ...source, name: basename(nextPath), path: nextPath }
  }

  async createFile(path: string, content = ''): Promise<VaultEntry> {
    const vault = this.requireVault()
    await vault.write(path, content)
    return { kind: 'file', name: basename(path), path }
  }

  async createFolder(path: string): Promise<VaultEntry> {
    const vault = this.requireVault()
    await vault.mkdir(path)
    return { kind: 'folder', name: basename(path), path }
  }

  async removeEntry(entry: VaultEntry): Promise<void> {
    const vault = this.requireVault()
    await vault.remove(entry.path)
  }

  private requireVault(): Vault {
    if (!this.vault) throw new Error('No Vault is open')
    return this.vault
  }

  private renameOpenLeaves(oldPath: string, newPath: string): void {
    for (const leaf of this.workspace.listLeaves()) {
      const path = filePathOf(leaf.view)
      if (!path || !matchesPathOrDescendant(path, oldPath)) continue
      const nextPath = newPath + path.slice(oldPath.length)
      this.workspace.updateLeafView(leaf.id, {
        type: this.workspace.getFileViewType(nextPath),
        title: basename(nextPath),
        state: withPath(leaf.view.state, nextPath),
      })
    }
  }

  private closeDeletedLeaves(path: string): void {
    // FileSystemObserver may echo an app-initiated rename as delete(oldPath)
    // after the canonical rename event. That old-path deletion must not turn
    // the already migrated leaf into an Untitled placeholder.
    if ([...this.pendingRenameDeletes].some((oldPath) =>
      matchesPathOrDescendant(path, oldPath)
    )) return
    for (const leaf of this.workspace.listLeaves()) {
      const leafPath = filePathOf(leaf.view)
      if (leafPath && matchesPathOrDescendant(leafPath, path)) {
        this.workspace.closeLeaf(leaf.id)
        // 区域的最后一个 leaf 无法被删除，退回可复用的空白 leaf。
        if (this.workspace.getLeafById(leaf.id)) {
          this.workspace.updateLeafView(leaf.id, {
            type: PLACEHOLDER_VIEW_TYPE,
            title: 'Untitled',
            state: null,
          })
        }
      }
    }
  }

  private beginRenameDeleteGuard(oldPath: string): void {
    this.pendingRenameDeletes.add(oldPath)
  }

  private endRenameDeleteGuard(oldPath: string): void {
    this.pendingRenameDeletes.delete(oldPath)
  }
}

export function canMoveEntry(entry: VaultEntry, targetDir: string): boolean {
  if (dirname(entry.path) === targetDir) return false
  return (
    entry.kind !== 'folder' ||
    (targetDir !== entry.path && !targetDir.startsWith(`${entry.path}/`))
  )
}

function filePathOf(view: ViewState): string | null {
  const state = view.state
  if (!state || typeof state !== 'object') return null
  const path = (state as { path?: unknown }).path
  return typeof path === 'string' ? path : null
}

function withPath(state: unknown, path: string): { path: string } {
  if (state && typeof state === 'object' && !Array.isArray(state)) {
    return { ...(state as Record<string, unknown>), path }
  }
  return { path }
}

function matchesPathOrDescendant(path: string, target: string): boolean {
  return path === target || path.startsWith(`${target}/`)
}
