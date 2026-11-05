import { Component } from './components/Component.ts'
import type { ViewState } from './components/View.ts'
import type { VaultEntry } from './vault/adapters/VaultAdapter.ts'
import { basename, dirname, joinPath } from './vault/adapters/VaultAdapter.ts'
import type { Vault } from './vault/vault.ts'
import { PLACEHOLDER_VIEW_TYPE } from './workspace/model.ts'
import type { Workspace } from './workspace/workspace.ts'
import type { MetadataCache } from './metadata/metadataCache.ts'
import { EditableFileView } from './components/FileView.ts'
import { parseMarkdown } from './lib/cm6/parseMetadataMarkdown.ts'
import { createWikiLinkFormatter, type WikiLinkPathFormat } from './metadata/wikiLinkPath.ts'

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
  private metadata: MetadataCache | null = null
  private readonly shouldUpdateLinks: () => boolean
  private readonly getLinkPathFormat: () => WikiLinkPathFormat
  private readonly askUpdateLinks: (path: string, count: number) => Promise<boolean | null>

  constructor(workspace: Workspace, shouldUpdateLinks: () => boolean = () => true,
    askUpdateLinks: (path: string, count: number) => Promise<boolean | null> = async () => false,
    getLinkPathFormat: () => WikiLinkPathFormat = () => 'short') {
    this.workspace = workspace
    this.shouldUpdateLinks = shouldUpdateLinks
    this.getLinkPathFormat = getLinkPathFormat
    this.askUpdateLinks = askUpdateLinks
  }

  setVault(vault: Vault | null, metadata: MetadataCache | null = null): void {
    this.vaultSubscriptions.unload()
    this.vault = vault
    this.metadata = metadata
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
    this.metadata = null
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
    let updateLinks = this.shouldUpdateLinks()
    if (!updateLinks && this.metadata) {
      await this.metadata.whenReady()
      await this.metadata.whenSettled()
      const count = this.getLinkSources(source.path).size
      if (count) {
        const choice = await this.askUpdateLinks(source.path, count)
        if (choice === null) return source
        updateLinks = choice
      }
    }
    const rewrites = updateLinks ? await this.prepareLinkRenames(source.path, nextPath) : []
    this.beginRenameDeleteGuard(source.path)
    try {
      await vault.rename(source.path, nextPath)
    } finally {
      this.endRenameDeleteGuard(source.path)
    }
    const failures: string[] = []
    for (const rewrite of rewrites) {
      const path = matchesPathOrDescendant(rewrite.path, source.path)
        ? nextPath + rewrite.path.slice(source.path.length) : rewrite.path
      try {
        if (this.workspace.listViewInstances().some(view =>
          view instanceof EditableFileView && view.file === path && view.isDirty())) {
          throw new Error('文件正在编辑')
        }
        await vault.write(path, rewrite.content, { expectedContentHash: rewrite.contentHash })
      } catch (error) { failures.push(`${path}：${String(error)}`) }
    }
    if (updateLinks) await this.metadata?.whenSettled()
    if (failures.length) throw new Error(`文件已重命名，但以下双链未更新，请检查：\n${failures.join('\n')}`)
    return { ...source, name: basename(nextPath), path: nextPath }
  }

  private async prepareLinkRenames(oldPath: string, newPath: string) {
    const metadata = this.metadata
    const vault = this.requireVault()
    const rewrites: Array<{ path: string; content: string; contentHash: string }> = []
    if (!metadata) return rewrites
    // Flush open drafts so newly added backlinks participate in the index snapshot.
    for (const view of this.workspace.listViewInstances()) {
      if (!(view instanceof EditableFileView) || !view.isDirty()) continue
      await view.save()
      if (view.isDirty()) throw new Error('请先处理未保存文件的冲突，再重命名')
    }
    await metadata.whenReady()
    await metadata.whenSettled()
    const sources = this.getLinkSources(oldPath)
    const paths = Object.keys(metadata.getFileMetas())
    const afterRename = (path: string) => matchesPathOrDescendant(path, oldPath) ? newPath + path.slice(oldPath.length) : path
    const formatLink = createWikiLinkFormatter(paths.map(afterRename))
    const format = this.getLinkPathFormat()
    // Moving a source also changes the base of its relative outgoing links.
    for (const path of paths) if (matchesPathOrDescendant(path, oldPath) && /\.md$/i.test(path)) sources.add(path)
    for (const path of sources) {
      if (!/\.md$/i.test(path)) continue
      const snapshot = await vault.readTextSnapshot(path)
      let content = snapshot.content
      const edits: Array<{ from: number; to: number; insert: string }> = []
      for (const link of parseMarkdown(content).outLinks) {
        const resolution = metadata.resolveLink(link.target, path)
        if (resolution.kind !== 'resolved') continue
        const targetMoved = matchesPathOrDescendant(resolution.path, oldPath)
        const relativeSourceMoved = afterRename(path) !== path && /^\.\.?\//.test(link.target.trim())
        if (!targetMoved && !relativeSourceMoved) continue
        const raw = content.slice(link.from, link.to)
        const match = /^!?\[\[([^#|\]]+)/.exec(raw)
        if (!match) continue
        const target = afterRename(resolution.path)
        const replacement = formatLink(target, afterRename(path), format, /\.md$/i.test(match[1].trim()))
        const offset = raw.indexOf('[[') + 2
        edits.push({ from: link.from + offset, to: link.from + offset + match[1].length,
          insert: match[1].replace(/\S(?:[\s\S]*\S)?/, () => replacement) })
      }
      for (const edit of edits.sort((a, b) => b.from - a.from)) {
        content = content.slice(0, edit.from) + edit.insert + content.slice(edit.to)
      }
      if (content !== snapshot.content) rewrites.push({ path, content, contentHash: snapshot.contentHash })
    }
    return rewrites
  }

  private getLinkSources(target: string): Set<string> {
    const sources = new Set<string>()
    if (!this.metadata) return sources
    for (const path of Object.keys(this.metadata.getFileMetas())) {
      if (!matchesPathOrDescendant(path, target)) continue
      for (const source of this.metadata.getBacklinksForFile(path).sources.keys()) {
        if (/\.md$/i.test(source)) sources.add(source)
      }
    }
    return sources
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
