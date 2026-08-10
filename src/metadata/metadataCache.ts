import { Events } from '../events.ts'
import { parseFrontmatter } from './parseFrontmatter.ts'
import {
  createMarkdownParser,
  type MarkdownParser,
} from '../lib/cm6/parseMarkdown.ts'
import type { FileStat, Vault } from '../vault/vault.ts'
import { basename, dirname } from '../vault/vault.ts'
import {
  IndexedDbMetadataCacheStore,
  type MetadataCacheStore,
} from './metadataCacheStore.ts'
import type { FileMeta, ListItem, WikiLinkInfo } from './types.ts'
import type { VaultIndex } from '../vault/VaultIndex.ts'
import {
  PortableIndexStore,
  type PortableMetadataEntry,
} from '../sync/portableIndex.ts'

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

const CACHE_SAVE_DELAY = 15_000
const CACHE_SAVE_MIN_INTERVAL = 30_000

export class MetadataCache extends Events<MetadataCacheEvents> {
  private readonly vaultIndex: VaultIndex
  private vault: Vault | null = null
  private unsubscribers: Array<() => void> = []
  private files = new Map<string, CachedFile>()
  private contents = new Map<string, CachedContentMetadata>()
  private markdown = new Map<string, CachedMarkdown>()
  private byStem = new Map<string, Set<string>>()
  private byName = new Map<string, Set<string>>()
  private byAlias = new Map<string, Set<string>>()
  private resolvedLinks = new Map<string, Map<string, number>>()
  private unresolvedLinks = new Map<string, Set<string>>()
  private backlinks = new Map<
    string,
    Map<string, WikiLinkInfo[]>
  >()
  private cacheStore: MetadataCacheStore | null = null
  private cacheLoaded = false
  private cacheSaveTimer: ReturnType<typeof setTimeout> | null = null
  private lastCacheSaveAt = 0
  private updateQueue: Promise<void> = Promise.resolve()
  private updateGeneration = 0
  private scanVersion = 0

  constructor(vaultIndex: VaultIndex) {
    super()
    this.vaultIndex = vaultIndex
  }

  setVault(vault: Vault | null): void {
    this.updateGeneration++
    this.unbindVault()
    this.vault = vault
    this.cacheStore = vault
      ? new IndexedDbMetadataCacheStore(vault.cacheKey)
      : null
    this.cacheLoaded = false
    this.lastCacheSaveAt = 0
    this.clear()
    if (!vault) return
    this.unsubscribers = [
      vault.on('create', (path) =>
        this.enqueueUpdate(() => this.refreshPath(path))),
      vault.on('modify', (path) =>
        this.enqueueUpdate(() => this.refreshPath(path))),
      vault.on(
        'rename',
        (oldPath, newPath) =>
          this.enqueueUpdate(() => this.renamePath(oldPath, newPath)),
      ),
      vault.on('delete', (path) =>
        this.enqueueUpdate(() => this.deletePath(path))),
    ]
  }

  dispose(): void {
    this.scanVersion++
    this.updateGeneration++
    if (this.cacheSaveTimer !== null) clearTimeout(this.cacheSaveTimer)
    this.cacheSaveTimer = null
    this.unbindVault()
    this.vault = null
    this.cacheStore = null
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

  /** Stops publishing the remainder of an in-progress full metadata pass. */
  cancelRebuild(): void {
    this.scanVersion++
  }

  /** Revalidates and indexes one file without scanning the rest of the Vault. */
  async refreshFile(path: string): Promise<void> {
    await this.vaultIndex.ensureReady()
    await this.vaultIndex.refreshPath(path)
    await this.loadCache()
    await this.enqueueUpdate(() => this.refreshPath(path))
  }

  /** Imports portable metadata into its independent content-addressed store. */
  async mergePortableMetadata(
    values: readonly PortableMetadataEntry[],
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
    if (changed) await this.persistCache()
  }

  async rebuild(): Promise<void> {
    const vault = this.vault
    if (!vault) return
    await this.vaultIndex.ensureReady()
    await this.loadCache()
    const parser = this.createParser()

    const version = ++this.scanVersion
    const nextPaths = new Set<string>()
    // FileTree can use a restored snapshot immediately; metadata waits for the
    // background filesystem verification before parsing source files.
    await this.vaultIndex.whenSettled()
    const entries = this.vaultIndex.getEntries()

    for (const entry of entries) {
      if (version !== this.scanVersion) return
      if (entry.kind !== 'file') continue
      const stat = entry.stat
      if (stat.kind !== 'file') continue
      nextPaths.add(entry.path)
      await this.indexFile(vault, entry.path, stat, parser)
    }

    for (const path of [...this.files.keys()]) {
      if (!nextPaths.has(path)) this.deletePath(path)
    }
    this.rebuildLinkIndexes()
    // Persist path -> contentHash before pruning content-addressed metadata.
    await this.vaultIndex.flush()
    await this.garbageCollect()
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
    if (isHiddenPath(path)) {
      if (
        this.files.has(path) ||
        [...this.files.keys()].some((filePath) => filePath.startsWith(`${path}/`))
      ) this.deletePath(path)
      return
    }
    const vault = this.vault
    const parser = this.createParser()
    if (!vault) return
    const stat = await vault.stat(path)
    if (vault !== this.vault) return
    if (!stat) {
      this.deletePath(path)
      return
    }
    if (stat.kind === 'folder') {
      await this.rebuild()
      return
    }
    await this.indexFile(vault, path, stat, parser)
    if (vault !== this.vault) return
    this.rebuildLinkIndexes()
    this.scheduleCacheSave()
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
    const markdownPath = isMarkdownPath(path)
    const indexedHash = this.contentHashForStat(path, stat)
    if (indexedHash) file.contentHash = indexedHash
    if (
      previous?.mtime === file.mtime &&
      previous.size === file.size &&
      previous.sourceRevision === file.sourceRevision &&
      this.markdown.has(path) === markdownPath &&
      (
        !markdownPath ||
        (
          typeof previous.contentHash === 'string' &&
          this.contents.has(previous.contentHash)
        )
      )
    ) {
      return
    }

    if (!markdownPath) {
      this.attachFile(file)
      return
    }

    if (file.contentHash) {
      const cached = this.contents.get(file.contentHash)
      if (cached) {
        this.attachFile(file, cached)
        return
      }
    }

    const content = await vault.read(path)
    if (vault !== this.vault) return
    const contentHash = await hashText(content)
    if (vault !== this.vault) return
    if (!this.vaultIndex.setContentHash(path, contentHash, stat)) {
      await this.vaultIndex.refreshDirs([dirname(path)])
      if (!this.vaultIndex.setContentHash(path, contentHash, stat)) return
    }
    file.contentHash = contentHash
    if (
      previous?.contentHash === contentHash &&
      this.markdown.has(path)
    ) {
      this.files.set(path, file)
      return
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
  }

  private attachFile(
    file: CachedFile,
    metadata?: CachedContentMetadata,
  ): void {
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

  private deletePath(path: string): void {
    const prefix = `${path}/`
    for (const filePath of [...this.files.keys()]) {
      if (filePath === path || filePath.startsWith(prefix)) {
        this.removeIndexes(filePath)
      }
    }
    this.rebuildLinkIndexes()
    this.scheduleCacheSave()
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
        if (generation !== this.updateGeneration) return
        await task()
      })
      .catch((error) => {
        console.error('Metadata cache update failed:', error)
      })
    return this.updateQueue
  }

  private unbindVault(): void {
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
      ...(stat.sourceRevision
        ? { sourceRevision: stat.sourceRevision }
        : {}),
    }
  }

  private contentHashForStat(path: string, stat: FileStat): string | null {
    const indexedStat = this.vaultIndex.getStat(path)
    if (
      indexedStat?.kind !== 'file' ||
      stat.kind !== 'file' ||
      indexedStat.mtime !== stat.mtime ||
      indexedStat.size !== stat.size ||
      indexedStat.sourceRevision !== stat.sourceRevision
    ) {
      return null
    }
    return this.vaultIndex.getContentHash(path)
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

        const targets = this.resolvedLinks.get(source) ?? new Map<string, number>()
        targets.set(resolution.path, (targets.get(resolution.path) ?? 0) + 1)
        this.resolvedLinks.set(source, targets)

        const sources = this.backlinks.get(resolution.path) ?? new Map<string, WikiLinkInfo[]>()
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
    const store = this.cacheStore
    const contents = (await store?.load(isCachedContentMetadata)) ?? []
    if (this.vault) {
      const portable = await new PortableIndexStore(this.vault).load()
      if (portable) {
        const known = new Set(contents.map((value) => value.contentHash))
        for (const metadata of portable.metadata) {
          if (!known.has(metadata.contentHash)) contents.push(metadata)
        }
      }
    }
    this.lastCacheSaveAt = Date.now()

    this.clear()
    for (const metadata of contents)
      this.contents.set(metadata.contentHash, metadata)
    for (const entry of this.vaultIndex.getEntries()) {
      if (entry.kind !== 'file' || entry.stat.kind !== 'file') continue
      const file = this.buildCachedFile(entry.path, entry.stat)
      if (entry.contentHash) file.contentHash = entry.contentHash
      const metadata = entry.contentHash
        ? this.contents.get(entry.contentHash)
        : undefined
      this.attachFile(file, metadata)
    }
    this.rebuildLinkIndexes()
    this.trigger('resolved')
  }

  private scheduleCacheSave(): void {
    if (!this.cacheStore || this.cacheSaveTimer !== null) return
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

  private async persistCache(): Promise<void> {
    if (!this.cacheStore || !this.cacheLoaded) return
    if (this.cacheSaveTimer !== null) {
      clearTimeout(this.cacheSaveTimer)
      this.cacheSaveTimer = null
    }
    await this.cacheStore.save(
      [...this.contents.values()].sort((left, right) =>
        left.contentHash.localeCompare(right.contentHash)),
    )
    this.lastCacheSaveAt = Date.now()
  }

  private async garbageCollect(): Promise<void> {
    const referenced = this.vaultIndex.getContentHashes()
    for (const contentHash of [...this.contents.keys()]) {
      if (!referenced.has(contentHash)) this.contents.delete(contentHash)
    }
    await this.persistCache()
  }
}

function isCachedContentMetadata(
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
    (value.kind === 'list' ||
      value.kind === 'task' ||
      value.kind === 'bujo') &&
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

async function hashText(content: string): Promise<string> {
  const bytes = new TextEncoder().encode(content)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}
