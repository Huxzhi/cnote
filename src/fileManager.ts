import { Component } from './components/Component.ts'
import type { ViewState } from './components/View.ts'
import type { Vault } from './vault/vault.ts'
import { basename } from './vault/vault.ts'
import {
  PLACEHOLDER_VIEW_TYPE,
  type Workspace,
  type WorkspaceLeaf,
} from './workspace/workspace.ts'

/**
 * 文件打开与文件生命周期协调。
 * 打开具有 path 的文件时，FileManager 根据扩展名选择 view type，并优先复用
 * 当前未固定、可导航的 leaf；明确传入 target 时始终在该 leaf 中打开。
 * 当文件被重命名或删除时，FileManager会自动更新或关闭对应的leaf。
 *
 */
export class FileManager {
  private readonly workspace: Workspace
  private readonly vaultSubscriptions = new Component()
  private readonly fileViewTypes = new Map<string, string>()

  constructor(workspace: Workspace) {
    this.workspace = workspace
  }

  setVault(vault: Vault | null): void {
    this.vaultSubscriptions.unload()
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
    this.fileViewTypes.clear()
  }

  registerFileViewType(extension: string, viewType: string): () => void {
    const key = normalizeExtension(extension)
    if (this.fileViewTypes.has(key)) {
      throw new Error(`File extension "${key}" already registered`)
    }
    this.fileViewTypes.set(key, viewType)
    return () => {
      if (this.fileViewTypes.get(key) === viewType)
        this.fileViewTypes.delete(key)
    }
  }

  openFile(path: string, target?: WorkspaceLeaf): WorkspaceLeaf {
    const viewType = this.viewTypeForPath(path)
    if (target) {
      target.navigate({
        type: viewType,
        title: basename(path),
        state: stateForPath(target, viewType, path),
      })
      target.setActive()
      return target
    }
    const existing = this.findOpenLeaf(path, viewType)
    if (existing) {
      this.workspace.setActiveLeaf(existing.id)
      return this.workspace.activeLeaf!
    }
    const leaf = this.workspace.getLeaf(false)
    leaf.navigate({
      type: viewType,
      title: basename(path),
      state: stateForPath(leaf, viewType, path),
    })
    leaf.setActive()
    return leaf
  }

  private renameOpenLeaves(oldPath: string, newPath: string): void {
    for (const leaf of this.workspace.listLeaves()) {
      const path = filePathOf(leaf.view)
      if (!path || !matchesPathOrDescendant(path, oldPath)) continue
      const nextPath = newPath + path.slice(oldPath.length)
      this.workspace.updateLeafView(leaf.id, {
        type: this.viewTypeForPath(nextPath),
        title: basename(nextPath),
        state: withPath(leaf.view.state, nextPath),
      })
    }
  }

  private closeDeletedLeaves(path: string): void {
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

  private viewTypeForPath(path: string): string {
    const name = basename(path).toLowerCase()
    let bestMatch = ''
    let viewType: string | null = null
    for (const [extension, type] of this.fileViewTypes) {
      if (
        extension.length <= bestMatch.length ||
        !name.endsWith(`.${extension}`)
      )
        continue
      bestMatch = extension
      viewType = type
    }
    return viewType ?? 'markdown'
  }

  private findOpenLeaf(path: string, type: string) {
    return this.workspace
      .listLeaves()
      .find((leaf) => leaf.view.type === type && filePathOf(leaf.view) === path)
  }
}

function stateForPath(
  leaf: WorkspaceLeaf,
  type: string,
  path: string,
): { path: string } & Record<string, unknown> {
  const current = leaf.getViewState()
  return current?.type === type ? withPath(current.state, path) : { path }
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

function normalizeExtension(extension: string): string {
  return extension.replace(/^\./, '').toLowerCase()
}
