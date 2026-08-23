import { Notice } from '../components/Notice.ts'
import { Events } from '../events.ts'
import {
  createMarkdownParser,
  type MarkdownParser,
} from '../lib/cm6/parseMarkdown.ts'
import type { Vault } from '../vault/VaultRuntime.ts'
import type { FileStat } from '../vault/adapters/VaultAdapter.ts'
import { basename } from '../vault/adapters/VaultAdapter.ts'
import {
  MetadataIndexArchive,
  type MetadataIndexArchiveResult,
} from './index/MetadataIndexArchive.ts'
import { MetadataIndexState } from './index/MetadataIndexState.ts'
import { MetadataStore, type MetadataCacheStore } from './metadataCacheStore.ts'
import {
  isStoredFileCacheEntry,
  MetadataFileStore,
  type StoredFileCacheEntry,
} from './metadataFileStore.ts'
import { parseFrontmatter } from './parseFrontmatter.ts'
import type { FileMeta, ListItem, WikiLinkInfo } from './types.ts'

export interface CachedFile {
  path: string
  name: string
  stem: string
  extension: string
  kind: 'file'
  mtime: number
  size: number
  sourceRevision?: string
  /** Markdown content hash; non-Markdown files are not read just to compute it. */
  contentHash?: string
}

export interface CachedContentMetadata {
  contentHash: string
  frontmatter: Record<string, unknown>
  aliases: string[]
  links: WikiLinkInfo[]
  tags: string[]
  lists: ListItem[]
}

export interface CachedMarkdown extends CachedContentMetadata {
  path: string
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

export interface BacklinkData {
  target: string
  sources: ReadonlyMap<string, readonly WikiLinkInfo[]>
}

interface MetadataIndexSchema {
  path: StoredFileCacheEntry
  metadata: CachedContentMetadata
}

const CACHE_SAVE_DELAY = 15_000
const CACHE_SAVE_MIN_INTERVAL = 30_000

export class MetadataCache extends Events<MetadataCacheEvents> {
  private readonly vault: Vault
  private unsubscribers: Array<() => void> = []
  private files = new Map<string, CachedFile>()
  private contents = new Map<string, CachedContentMetadata>()
  private markdown = new Map<string, CachedMarkdown>()
  private byStem = new Map<string, Set<string>>()
  private byName = new Map<string, Set<string>>()
  private byAlias = new Map<string, Set<string>>()
  private resolvedLinks = new Map<string, Map<string, number>>()
  private unresolvedLinks = new Map<string, Set<string>>()
  private backlinks = new Map<string, Map<string, WikiLinkInfo[]>>()
  private readonly fileStore: MetadataFileStore
  private readonly contentStore: MetadataCacheStore
  private readonly indexState: MetadataIndexState<MetadataIndexSchema>
  private readonly indexArchive: MetadataIndexArchive
  private indexExportPromise: Promise<void> | null = null
  private cacheLoaded = false
  private cacheSaveTimer: ReturnType<typeof setTimeout> | null = null
  private lastCacheSaveAt = 0
  private updateQueue: Promise<void> = Promise.resolve()
  private updateGeneration = 0
  private scanVersion = 0
  private disposed = false

  private constructor(vault: Vault) {
    super()
    this.vault = vault
    this.indexState = new MetadataIndexState<MetadataIndexSchema>({
      path: {
        validate: (key, value): value is StoredFileCacheEntry =>
          isStoredFileCacheEntry(value) && value.path === key,
      },
      metadata: {
        validate: (key, value): value is CachedContentMetadata =>
          isCachedContentMetadata(value) && value.contentHash === key,
      },
    })
    this.fileStore = new MetadataFileStore(this.indexState.collection('path'))
    this.contentStore = new MetadataStore(
      this.indexState.collection('metadata'),
    )
    this.indexArchive = new MetadataIndexArchive(vault, this.indexState)
    this.unsubscribers = [
      vault.on('create', (path) =>
        this.enqueueUpdate(() => this.refreshPath(path)),
      ),
      vault.on('modify', (path) =>
        this.enqueueUpdate(() => this.refreshPath(path)),
      ),
      vault.on('rename', (oldPath, newPath) =>
        this.enqueueUpdate(() => this.renamePath(oldPath, newPath)),
      ),
      vault.on('delete', (path) =>
        this.enqueueUpdate(() => {
          this.deletePath(path)
        }),
      ),
      vault.on('rescan', () => this.enqueueUpdate(() => this.rebuild())),
    ]
  }

  /**
   * Creates the cache for one initialized Vault and restores its local archive
   * before exposing the service to the rest of the App.
   */
  static async create(vault: Vault): Promise<MetadataCache> {
    const cache = new MetadataCache(vault)
    try {
      await cache.restoreLocalIndex()
      return cache
    } catch (error) {
      cache.dispose()
      throw error
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.scanVersion++
    this.updateGeneration++
    if (this.cacheSaveTimer !== null) clearTimeout(this.cacheSaveTimer)
    this.cacheSaveTimer = null
    this.unsubscribeVaultEvents()
    this.indexState.clear()
    this.lastCacheSaveAt = 0
    this.clear()
  }

  async flush(): Promise<void> {
    if (this.cacheSaveTimer !== null) {
      clearTimeout(this.cacheSaveTimer)
      this.cacheSaveTimer = null
    }
    await this.updateQueue
    await this.persistCache()
  }

  whenIdle(): Promise<void> {
    return this.updateQueue
  }

  /** Runtime path index. Persisted records contain only path/hash/mtime/size. */
  get fileCache(): ReadonlyMap<string, CachedFile> {
    return this.files
  }

  /** Content-addressed parsed metadata shared by every path with the same hash. */
  get metadata(): ReadonlyMap<string, CachedContentMetadata> {
    return this.contents
  }

  /** Restores HEAD/checkpoint/deltas while the service is being created. */
  private async restoreLocalIndex(): Promise<void> {
    await this.indexArchive.initialize()
    await this.reloadStoredIndex()
  }

  /**
   * User-initiated index export. Coalesces repeated clicks and owns its UI
   * feedback so callers do not need App-level export state.
   */
  exportIndex(): Promise<void> {
    if (this.indexExportPromise) return this.indexExportPromise
    const pending = this.flushIndex()
      .then(({ generation }) => {
        new Notice(`索引已导出到 .cnote（第 ${generation} 代）`)
      })
      .catch((error) => {
        const detail = error instanceof Error ? error.message : String(error)
        console.error('Index export failed:', error)
        new Notice(`索引导出失败：${detail}`)
      })
      .finally(() => {
        if (this.indexExportPromise === pending) this.indexExportPromise = null
      })
    this.indexExportPromise = pending
    return pending
  }

  /** Persists Maps for lifecycle and sync callers without UI feedback. */
  async flushIndex(): Promise<MetadataIndexArchiveResult> {
    await this.flush()
    return this.indexArchive.exportIndex()
  }

  /** Imports a synchronized archive and rebuilds all runtime derived indexes. */
  async importIndex(): Promise<MetadataIndexArchiveResult | null> {
    const result = await this.indexArchive.importIndex()
    if (result) await this.reloadStoredIndex()
    return result
  }

  /** Rebuilds runtime path and metadata Maps after an archive import. */
  private async reloadStoredIndex(): Promise<void> {
    await this.updateQueue
    this.cacheLoaded = false
    this.clear()
    await this.loadCache()
  }

  /** Stops publishing the remainder of an in-progress full metadata pass. */
  cancelRebuild(): void {
    this.scanVersion++
  }

  /** Revalidates and indexes one file without scanning the rest of the Vault. */
  async refreshFile(path: string): Promise<void> {
    if (this.disposed) return
    await this.vault.whenReady()
    await this.loadCache()
    await this.enqueueUpdate(() => this.refreshPath(path))
  }

  /** Adds trusted content-addressed metadata without depending on its producer. */
  async mergeContentMetadata(
    values: readonly CachedContentMetadata[],
  ): Promise<void> {
    await this.loadCache()
    let changed = false
    for (const value of values) {
      if (!isCachedContentMetadata(value)) continue
      const current = this.contents.get(value.contentHash)
      const next: CachedContentMetadata = {
        contentHash: value.contentHash,
        frontmatter: value.frontmatter,
        aliases: value.aliases,
        links: value.links,
        tags: value.tags,
        lists: value.lists,
      }
      if (JSON.stringify(current) === JSON.stringify(next)) continue
      this.contents.set(value.contentHash, next)
      changed = true
    }
    if (changed) await this.persistCache(false)
  }

  async rebuild(): Promise<void> {
    if (this.disposed) return
    const vault = this.vault
    await vault.whenReady()
    await this.loadCache()
    const parser = this.createParser()

    const version = ++this.scanVersion
    const nextPaths = new Set<string>()
    let changed = false
    await vault.whenSettled()
    const entries = vault.getFiles()

    for (const entry of entries) {
      if (version !== this.scanVersion) return
      const stat = entry.stat
      if (stat.kind !== 'file') continue
      nextPaths.add(entry.path)
      changed =
        (await this.indexFile(vault, entry.path, stat, parser)) || changed
    }

    for (const path of [...this.files.keys()]) {
      if (!nextPaths.has(path)) {
        this.removeIndexes(path)
        this.trigger('deleted', path)
        changed = true
      }
    }
    if (!changed) {
      if (this.garbageCollect()) await this.persistCache()
      return
    }
    this.rebuildLinkIndexes()
    this.garbageCollect()
    await this.persistCache()
    this.trigger('resolved')
  }

  getFileCache(path: string): CachedMarkdown | null {
    return this.markdown.get(path) ?? null
  }

  getContentMetadata(contentHash: string): CachedContentMetadata | null {
    return this.contents.get(contentHash) ?? null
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

  getResolvedLinks(path: string): ReadonlyMap<string, number> {
    return this.resolvedLinks.get(path) ?? new Map()
  }

  getUnresolvedLinks(): ReadonlyMap<string, ReadonlySet<string>>
  getUnresolvedLinks(target: string): ReadonlySet<string>
  getUnresolvedLinks(
    target?: string,
  ): ReadonlyMap<string, ReadonlySet<string>> | ReadonlySet<string> {
    if (target !== undefined)
      return this.unresolvedLinks.get(normalizeKey(target)) ?? new Set()
    return this.unresolvedLinks
  }

  getBacklinksForFile(path: string): BacklinkData {
    return {
      target: path,
      sources: this.backlinks.get(path) ?? new Map(),
    }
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

  private createParser(): MarkdownParser {
    return createMarkdownParser()
  }

  private async refreshPath(path: string): Promise<void> {
    if (this.disposed) return
    const vault = this.vault
    if (!vault.isPathVisible(path)) {
      if (
        this.files.has(path) ||
        [...this.files.keys()].some((filePath) =>
          filePath.startsWith(`${path}/`),
        )
      )
        this.deletePath(path)
      return
    }
    const parser = this.createParser()
    const stat = await vault.stat(path)
    if (this.disposed) return
    if (!stat) {
      this.deletePath(path)
      return
    }
    if (stat.kind === 'folder') {
      await this.rebuild()
      return
    }
    const changed = await this.indexFile(vault, path, stat, parser)
    if (this.disposed) return
    if (!changed) return
    this.rebuildLinkIndexes()
    this.garbageCollect()
    this.scheduleCacheSave()
    this.trigger('changed', path)
  }

  private async renamePath(oldPath: string, newPath: string): Promise<void> {
    this.deletePath(oldPath, true)
    await this.refreshPath(newPath)
  }

  private async indexFile(
    vault: Vault,
    path: string,
    stat: FileStat,
    parser: MarkdownParser,
  ): Promise<boolean> {
    const file = this.buildCachedFile(path, stat)
    const previous = this.files.get(path)
    const markdownPath = isMarkdownPath(path)
    const indexedHash = this.contentHashForStat(path, stat)
    if (indexedHash) file.contentHash = indexedHash
    if (
      previous?.mtime === file.mtime &&
      previous.size === file.size &&
      previous.sourceRevision === file.sourceRevision &&
      this.markdown.has(path) === markdownPath &&
      (!markdownPath ||
        (typeof previous.contentHash === 'string' &&
          this.contents.has(previous.contentHash)))
    ) {
      return false
    }

    if (!markdownPath) {
      this.attachFile(file)
      return true
    }

    if (file.contentHash) {
      const cached = this.contents.get(file.contentHash)
      if (cached) {
        this.attachFile(file, cached)
        return true
      }
    }

    const content = await vault.read(path)
    if (this.disposed) return false
    const contentHash = await hashText(content)
    if (this.disposed) return false
    file.contentHash = contentHash
    if (previous?.contentHash === contentHash && this.markdown.has(path)) {
      this.files.set(path, file)
      return true
    }

    let metadata = this.contents.get(file.contentHash)
    if (!metadata) {
      const { frontmatter } = parseFrontmatter(content)
      const parsed = parser.parse(content)
      const aliases = extractAliases(frontmatter.aliases)
      metadata = {
        contentHash: file.contentHash,
        frontmatter,
        aliases,
        links: parsed.outLinks,
        tags: parsed.inlineTags,
        lists: parsed.lists,
      }
      this.contents.set(file.contentHash, metadata)
    }
    this.attachFile(file, metadata)
    return true
  }

  private attachFile(file: CachedFile, metadata?: CachedContentMetadata): void {
    this.removeIndexes(file.path)
    this.files.set(file.path, file)
    this.addToMap(this.byName, normalizeKey(file.name), file.path)
    this.addToMap(this.byStem, normalizeKey(file.stem), file.path)
    if (!metadata) return
    const markdown: CachedMarkdown = { path: file.path, ...metadata }
    this.markdown.set(file.path, markdown)
    for (const alias of markdown.aliases)
      this.addToMap(this.byAlias, normalizeKey(alias), file.path)
  }

  private deletePath(path: string, preserveContent = false): boolean {
    const prefix = `${path}/`
    let changed = false
    for (const filePath of [...this.files.keys()]) {
      if (filePath === path || filePath.startsWith(prefix)) {
        this.removeIndexes(filePath)
        changed = true
      }
    }
    if (!changed) return false
    this.rebuildLinkIndexes()
    if (!preserveContent) this.garbageCollect()
    this.scheduleCacheSave()
    this.trigger('deleted', path)
    return true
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
    this.contents.clear()
    this.markdown.clear()
    this.byStem.clear()
    this.byName.clear()
    this.byAlias.clear()
    this.resolvedLinks.clear()
    this.unresolvedLinks.clear()
    this.backlinks.clear()
  }

  private enqueueUpdate(task: () => void | Promise<void>): Promise<void> {
    const generation = this.updateGeneration
    this.updateQueue = this.updateQueue
      .then(async () => {
        if (this.disposed || generation !== this.updateGeneration) return
        await task()
      })
      .catch((error) => {
        console.error('Metadata cache update failed:', error)
      })
    return this.updateQueue
  }

  private unsubscribeVaultEvents(): void {
    for (const unsub of this.unsubscribers) unsub()
    this.unsubscribers = []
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
      ...(stat.sourceRevision ? { sourceRevision: stat.sourceRevision } : {}),
    }
  }

  private contentHashForStat(path: string, stat: FileStat): string | null {
    const indexed = this.files.get(path)
    if (
      !indexed ||
      stat.kind !== 'file' ||
      indexed.mtime !== stat.mtime ||
      indexed.size !== stat.size
    )
      return null
    return indexed.contentHash ?? null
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

  private rebuildLinkIndexes(): void {
    this.resolvedLinks.clear()
    this.unresolvedLinks.clear()
    this.backlinks.clear()

    for (const [source, metadata] of this.markdown) {
      for (const link of metadata.links) {
        const resolution = this.resolveLink(link.target)
        if (resolution.kind !== 'resolved') {
          const key = normalizeKey(link.target)
          const sources = this.unresolvedLinks.get(key) ?? new Set<string>()
          sources.add(source)
          this.unresolvedLinks.set(key, sources)
          continue
        }

        const targets =
          this.resolvedLinks.get(source) ?? new Map<string, number>()
        targets.set(resolution.path, (targets.get(resolution.path) ?? 0) + 1)
        this.resolvedLinks.set(source, targets)

        const sources =
          this.backlinks.get(resolution.path) ??
          new Map<string, WikiLinkInfo[]>()
        const links = sources.get(source) ?? []
        links.push(link)
        sources.set(source, links)
        this.backlinks.set(resolution.path, sources)
      }
    }
  }

  private async loadCache(): Promise<void> {
    if (this.cacheLoaded) return
    this.cacheLoaded = true
    const [files, contents] = await Promise.all([
      Promise.resolve(this.fileStore.load()),
      this.contentStore.load(isCachedContentMetadata),
    ])
    this.lastCacheSaveAt = Date.now()

    this.clear()
    for (const metadata of contents)
      this.contents.set(metadata.contentHash, metadata)
    for (const entry of files) {
      const file = this.buildCachedFile(entry.path, {
        kind: 'file',
        mtime: entry.mtime,
        size: entry.size,
      })
      if (entry.hash) file.contentHash = entry.hash
      const metadata = entry.hash ? this.contents.get(entry.hash) : undefined
      this.attachFile(file, metadata)
    }
    this.rebuildLinkIndexes()
    this.trigger('resolved')
  }

  private scheduleCacheSave(): void {
    if (this.cacheSaveTimer !== null) return
    const sinceLastSave = Date.now() - this.lastCacheSaveAt
    const delay = Math.max(
      CACHE_SAVE_DELAY,
      CACHE_SAVE_MIN_INTERVAL - sinceLastSave,
    )
    this.cacheSaveTimer = setTimeout(() => {
      this.cacheSaveTimer = null
      void this.persistCache()
    }, delay)
    const timer = this.cacheSaveTimer as unknown as { unref?: () => void }
    timer.unref?.()
  }

  private async persistCache(journal = true): Promise<void> {
    if (!this.cacheLoaded) return
    if (this.cacheSaveTimer !== null) {
      clearTimeout(this.cacheSaveTimer)
      this.cacheSaveTimer = null
    }
    this.fileStore.save(
      [...this.files.values()]
        .map(
          (file): StoredFileCacheEntry => ({
            path: file.path,
            mtime: file.mtime,
            size: file.size,
            ...(file.contentHash ? { hash: file.contentHash } : {}),
          }),
        )
        .sort((left, right) => left.path.localeCompare(right.path)),
      journal,
    )
    await this.contentStore.save(
      [...this.contents.values()].sort((left, right) =>
        left.contentHash.localeCompare(right.contentHash),
      ),
      { journal },
    )
    this.lastCacheSaveAt = Date.now()
  }

  private garbageCollect(): boolean {
    const referenced = new Set(
      [...this.files.values()].flatMap((file) =>
        file.contentHash ? [file.contentHash] : [],
      ),
    )
    let changed = false
    for (const contentHash of [...this.contents.keys()]) {
      if (!referenced.has(contentHash)) {
        this.contents.delete(contentHash)
        changed = true
      }
    }
    return changed
  }
}

export function isCachedContentMetadata(
  value: unknown,
): value is CachedContentMetadata {
  return (
    isRecord(value) &&
    isContentHash(value.contentHash) &&
    isRecord(value.frontmatter) &&
    isStringArray(value.aliases) &&
    Array.isArray(value.links) &&
    value.links.every(isWikiLinkInfo) &&
    isStringArray(value.tags) &&
    Array.isArray(value.lists) &&
    value.lists.every(isListItem)
  )
}

function isWikiLinkInfo(value: unknown): value is WikiLinkInfo {
  return (
    isRecord(value) &&
    typeof value.target === 'string' &&
    (value.alias === undefined || typeof value.alias === 'string') &&
    (value.anchor === undefined || typeof value.anchor === 'string') &&
    isStringArray(value.headingPath) &&
    isStringArray(value.lineTags) &&
    Number.isInteger(value.from) &&
    Number.isInteger(value.to)
  )
}

function isListItem(value: unknown): value is ListItem {
  return (
    isRecord(value) &&
    (value.kind === 'list' || value.kind === 'task' || value.kind === 'bujo') &&
    typeof value.text === 'string' &&
    typeof value.visual === 'string' &&
    Number.isInteger(value.line) &&
    Number.isInteger(value.lineCount) &&
    (value.heading === null || typeof value.heading === 'string') &&
    (value.parent === null || Number.isInteger(value.parent)) &&
    Array.isArray(value.children) &&
    value.children.every(isListItem) &&
    typeof value.symbol === 'string' &&
    (value.signifier === null || typeof value.signifier === 'string') &&
    (value.status === null || typeof value.status === 'string') &&
    typeof value.checked === 'boolean' &&
    isStringRecord(value.fields) &&
    isStringArray(value.tags)
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    isRecord(value) &&
    Object.values(value).every((item) => typeof item === 'string')
  )
}

function isContentHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

function isMarkdownPath(path: string): boolean {
  return path.toLowerCase().endsWith('.md')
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

async function hashText(content: string): Promise<string> {
  const bytes = new TextEncoder().encode(content)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}
