import type { App } from '../App.ts'
import { Events } from '../events.ts'
import { parseFrontmatter } from '../plugins/core/editor/parseFrontmatter.ts'
import type {
  MarkdownEditorApi,
  MarkdownParser,
} from '../plugins/core/editor/parseMarkdown.ts'
import type { FileStat, Vault, VaultEntry } from '../vault/vault.ts'
import { basename } from '../vault/vault.ts'
import type { FileMeta, ListItem, WikiLinkInfo } from './types.ts'

export interface CachedFile {
  path: string
  name: string
  stem: string
  extension: string
  kind: 'file'
  mtime: number
  size: number
  versionKey: string
}

export interface CachedMarkdown {
  path: string
  versionKey: string
  frontmatter: Record<string, unknown>
  aliases: string[]
  links: WikiLinkInfo[]
  tags: string[]
  lists: ListItem[]
}

export interface LinkCandidate {
  path: string
  via: 'path' | 'stem' | 'filename' | 'alias'
}

export type LinkResolution =
  | { kind: 'resolved'; path: string; via: LinkCandidate['via'] }
  | { kind: 'ambiguous'; candidates: LinkCandidate[] }
  | { kind: 'missing' }

export type MetadataCacheEvents = {
  changed: (path: string) => void
  deleted: (path: string) => void
  resolved: () => void
}

const MARKDOWN_EDITOR_API_ID = 'markdown-editor'

export class MetadataCache extends Events<MetadataCacheEvents> {
  private app: App
  private vault: Vault | null = null
  private unsubscribers: Array<() => void> = []
  private files = new Map<string, CachedFile>()
  private markdown = new Map<string, CachedMarkdown>()
  private byStem = new Map<string, Set<string>>()
  private byName = new Map<string, Set<string>>()
  private byAlias = new Map<string, Set<string>>()
  private scanVersion = 0

  constructor(app: App) {
    super()
    this.app = app
  }

  setVault(vault: Vault | null): void {
    this.unbindVault()
    this.vault = vault
    this.clear()
    if (!vault) return
    this.unsubscribers = [
      vault.on('create', (path) => void this.refreshPath(path)),
      vault.on('modify', (path) => void this.refreshPath(path)),
      vault.on(
        'rename',
        (oldPath, newPath) => void this.renamePath(oldPath, newPath),
      ),
      vault.on('delete', (path) => this.deletePath(path)),
    ]
  }

  dispose(): void {
    this.scanVersion++
    this.unbindVault()
    this.vault = null
    this.clear()
  }

  async rebuild(): Promise<void> {
    const vault = this.vault
    if (!vault) return
    const parser = this.createParser()
    if (!parser) return

    const version = ++this.scanVersion
    const nextPaths = new Set<string>()
    const entries = await this.walk(vault, '')

    for (const entry of entries) {
      if (version !== this.scanVersion) return
      if (entry.kind !== 'file') continue
      const stat = await vault.stat(entry.path)
      if (!stat || stat.kind !== 'file') continue
      nextPaths.add(entry.path)
      await this.indexFile(vault, entry.path, stat, parser)
    }

    for (const path of [...this.files.keys()]) {
      if (!nextPaths.has(path)) this.deletePath(path)
    }
    this.trigger('resolved')
  }

  getFileCache(path: string): CachedMarkdown | null {
    return this.markdown.get(path) ?? null
  }

  getFile(path: string): CachedFile | null {
    return this.files.get(path) ?? null
  }

  getFiles(): CachedFile[] {
    return [...this.files.values()]
  }

  getMarkdownFiles(): CachedMarkdown[] {
    return [...this.markdown.values()]
  }

  getFileMetas(): Record<string, FileMeta> {
    const out: Record<string, FileMeta> = {}
    for (const file of this.files.values()) {
      out[file.path] = {
        kind: 'file',
        name: file.name,
        path: file.path,
        mtime: file.mtime,
        size: file.size,
        aliases: this.markdown.get(file.path)?.aliases,
      }
    }
    return out
  }

  resolveLink(target: string): LinkResolution {
    const raw = target.trim()
    if (!raw) return { kind: 'missing' }
    const withoutAnchor = raw.split('#', 1)[0]
    const candidates = new Map<string, LinkCandidate>()
    const add = (
      paths: Iterable<string> | undefined,
      via: LinkCandidate['via'],
    ) => {
      if (!paths) return
      for (const path of paths) candidates.set(path, { path, via })
    }

    const exactPath = this.canonicalMarkdownPath(withoutAnchor)
    if (this.files.has(exactPath))
      return { kind: 'resolved', path: exactPath, via: 'path' }

    add(this.byStem.get(normalizeKey(withoutAnchor)), 'stem')
    add(this.byName.get(normalizeKey(withoutAnchor)), 'filename')
    if (candidates.size === 1) {
      const only = [...candidates.values()][0]
      return { kind: 'resolved', path: only.path, via: only.via }
    }
    if (candidates.size > 1)
      return { kind: 'ambiguous', candidates: [...candidates.values()] }

    add(this.byAlias.get(normalizeKey(withoutAnchor)), 'alias')
    if (candidates.size === 1) {
      const only = [...candidates.values()][0]
      return { kind: 'resolved', path: only.path, via: only.via }
    }
    if (candidates.size > 1)
      return { kind: 'ambiguous', candidates: [...candidates.values()] }
    return { kind: 'missing' }
  }

  private createParser(): MarkdownParser | null {
    return (
      this.app
        .getPluginApi<MarkdownEditorApi>(MARKDOWN_EDITOR_API_ID)
        ?.createParser() ?? null
    )
  }

  private async refreshPath(path: string): Promise<void> {
    if (isHiddenPath(path)) {
      this.deletePath(path)
      return
    }
    const vault = this.vault
    const parser = this.createParser()
    if (!vault || !parser) return
    const stat = await vault.stat(path)
    if (!stat) {
      this.deletePath(path)
      return
    }
    if (stat.kind === 'folder') {
      await this.rebuild()
      return
    }
    await this.indexFile(vault, path, stat, parser)
    this.trigger('changed', path)
  }

  private async renamePath(oldPath: string, newPath: string): Promise<void> {
    this.deletePath(oldPath)
    await this.refreshPath(newPath)
  }

  private async indexFile(
    vault: Vault,
    path: string,
    stat: FileStat,
    parser: MarkdownParser,
  ): Promise<void> {
    const file = this.buildCachedFile(path, stat)
    const previous = this.files.get(path)
    if (
      previous?.versionKey === file.versionKey &&
      this.markdown.has(path) === isMarkdownPath(path)
    ) {
      return
    }

    this.removeIndexes(path)
    this.files.set(path, file)
    this.addToMap(this.byName, normalizeKey(file.name), path)
    this.addToMap(this.byStem, normalizeKey(file.stem), path)

    if (isMarkdownPath(path)) {
      const content = await vault.read(path)
      const { frontmatter } = parseFrontmatter(content)
      const parsed = parser.parse(content)
      const aliases = extractAliases(frontmatter.aliases)
      const md: CachedMarkdown = {
        path,
        versionKey: file.versionKey,
        frontmatter,
        aliases,
        links: parsed.outLinks,
        tags: parsed.inlineTags,
        lists: parsed.lists,
      }
      this.markdown.set(path, md)
      for (const alias of aliases)
        this.addToMap(this.byAlias, normalizeKey(alias), path)
    }
  }

  private deletePath(path: string): void {
    const prefix = `${path}/`
    for (const filePath of [...this.files.keys()]) {
      if (filePath === path || filePath.startsWith(prefix)) {
        this.removeIndexes(filePath)
      }
    }
    this.trigger('deleted', path)
  }

  private removeIndexes(path: string): void {
    const file = this.files.get(path)
    if (file) {
      this.removeFromMap(this.byName, normalizeKey(file.name), path)
      this.removeFromMap(this.byStem, normalizeKey(file.stem), path)
      this.files.delete(path)
    }
    const md = this.markdown.get(path)
    if (md) {
      for (const alias of md.aliases)
        this.removeFromMap(this.byAlias, normalizeKey(alias), path)
      this.markdown.delete(path)
    }
  }

  private clear(): void {
    this.files.clear()
    this.markdown.clear()
    this.byStem.clear()
    this.byName.clear()
    this.byAlias.clear()
  }

  private unbindVault(): void {
    for (const unsub of this.unsubscribers) unsub()
    this.unsubscribers = []
  }

  private async walk(vault: Vault, dir: string): Promise<VaultEntry[]> {
    const out: VaultEntry[] = []
    for (const entry of await vault.list(dir)) {
      out.push(entry)
      if (entry.kind === 'folder' && !isHiddenPath(entry.path)) {
        out.push(...(await this.walk(vault, entry.path)))
      }
    }
    return out
  }

  private buildCachedFile(path: string, stat: FileStat): CachedFile {
    const name = basename(path)
    const dot = name.lastIndexOf('.')
    const extension = dot > 0 ? name.slice(dot).toLowerCase() : ''
    const stem = dot > 0 ? name.slice(0, dot) : name
    return {
      path,
      name,
      stem,
      extension,
      kind: 'file',
      mtime: stat.mtime,
      size: stat.size,
      versionKey: `${stat.mtime}:${stat.size}`,
    }
  }

  private canonicalMarkdownPath(target: string): string {
    return target.endsWith('.md') ? target : `${target}.md`
  }

  private addToMap(
    map: Map<string, Set<string>>,
    key: string,
    path: string,
  ): void {
    const set = map.get(key) ?? new Set<string>()
    set.add(path)
    map.set(key, set)
  }

  private removeFromMap(
    map: Map<string, Set<string>>,
    key: string,
    path: string,
  ): void {
    const set = map.get(key)
    if (!set) return
    set.delete(path)
    if (set.size === 0) map.delete(key)
  }
}

function isMarkdownPath(path: string): boolean {
  return path.toLowerCase().endsWith('.md')
}

function isHiddenPath(path: string): boolean {
  return path.split('/').some((segment) => segment.startsWith('.'))
}

function normalizeKey(value: string): string {
  return value.trim().replace(/\.md$/i, '').toLocaleLowerCase()
}

function extractAliases(value: unknown): string[] {
  if (Array.isArray(value))
    return value
      .map(String)
      .map((s) => s.trim())
      .filter(Boolean)
  if (typeof value === 'string')
    return value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  return []
}
