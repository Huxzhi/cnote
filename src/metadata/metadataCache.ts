import { resolveRelativeWikiTarget } from './wikiLinkPath.ts'
import { Events } from '../events.ts'
import type { FileStat } from '../vault/adapters/VaultAdapter.ts'
import {
  basename,
} from '../vault/adapters/VaultAdapter.ts'
import type { Vault } from '../vault/vault.ts'
import {
  ArchiveBaseMismatchError,
  type ArchiveBaseState,
  type ArchiveCapture,
  type ArchiveEntry,
  ArchiveFormatError,
  type ArchivePendingChange,
  type ArchiveExportToken,
  loadArchiveDocuments,
  prepareArchiveExport,
  type IncrementalArchiveSnapshot,
} from './cache/IncrementalArchive.ts'
import {
  clearMetadataArchive,
  publishMetadataArchive,
  readMetadataArchiveDocuments,
  readMetadataArchiveHead,
  withMetadataArchiveLock,
} from './cache/MetadataArchiveFiles.ts'
import {
  archiveBaseOf,
  archiveResult,
  changeId,
  extractAliases,
  hashText,
  isMarkdownPath,
  isMetadataArchiveEntry,
  normalizeMetadataKey as normalizeKey,
  replaceRecords,
  type StoredContentMetadata,
  type StoredPathMetadata,
  validatePathMetadataReferences,
} from './metadataCacheData.ts'
import {
  createMetadataContentParser,
  type MetadataContentParser,
} from './metadataParser.ts'
import { MetadataWorker } from './metadataWorker.ts'
import type {
  FileMeta,
  ListItem,
  TagReference,
  WikiLinkInfo,
} from './types.ts'

export interface CachedFile {
  path: string
  name: string
  stem: string
  extension: string
  kind: 'file'
  mtime: number
  size: number
}

interface InternalCachedFile extends CachedFile {
  sourceRevision?: string
  contentHash?: string
}


/** Public path -> parsed metadata view. Content identity stays internal. */
export interface CachedMetadata {
  path: string
  frontmatter: Record<string, unknown>
  aliases: string[]
  links: WikiLinkInfo[]
  tags: string[]
  tagReferences: TagReference[]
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
  'export-status': (message: string) => void
  changed: (path: string) => void
  deleted: (path: string) => void
  resolve: (path: string) => void
  resolved: () => void
}

export interface BacklinkData {
  target: string
  sources: ReadonlyMap<string, readonly WikiLinkInfo[]>
}

export interface MetadataCacheArchiveResult {
  generation: number
  headHash: string
}

export interface MetadataCacheOptions {
  archivePath?: string
  /** Runtime auto-export debounce; tests may lower it deterministically. */
  autoExportDelay?: number
  /** Minimum interval between successful runtime archive exports. */
  autoExportMinInterval?: number
}

export interface MetadataRebuildOptions {
  /** Use the background parser for cold recovery or a synchronized batch. */
  preferWorker?: boolean
}

export interface EditorMetadataSnapshot {
  frontmatter: Record<string, unknown>
  links: WikiLinkInfo[]
  tags: string[]
  tagReferences: TagReference[]
  lists: ListItem[]
}

interface PreparedEditorMetadata {
  token: symbol
  size: number
  metadata: StoredContentMetadata
}

interface PendingForegroundUpdate {
  generation: number
  task: () => void | Promise<void>
  resolve: () => void
}

export const DEFAULT_METADATA_CACHE_PATH = '.cnote/metadataCache'
const AUTO_EXPORT_DELAY = 15_000
const AUTO_EXPORT_MIN_INTERVAL = 30_000
const LINK_BATCH_SOURCES = 64
const LINK_BATCH_REFERENCES = 256

export interface MetadataIndexingStatus {
  initialized: boolean
  phase: 'idle' | 'scanning' | 'resolving' | 'updating' | 'disposed'
  remainingScanFiles: number
  pendingUpdates: number
  pendingLinkSources: number
}

export class MetadataCache extends Events<MetadataCacheEvents> {
  private readonly vault: Vault
  private unsubscribers: Array<() => void> = []
  private files = new Map<string, InternalCachedFile>()
  private contents = new Map<string, StoredContentMetadata>()
  private pathMetadata = new Map<string, CachedMetadata>()
  private revisions = new Map<string, number>()
  private nextRevision = 1
  private byStem = new Map<string, Set<string>>()
  private byName = new Map<string, Set<string>>()
  private byAlias = new Map<string, Set<string>>()
  private resolvedLinks = new Map<string, Map<string, number>>()
  private unresolvedLinks = new Map<string, Set<string>>()
  private backlinks = new Map<string, Map<string, WikiLinkInfo[]>>()
  private outgoing = new Map<string, Array<{ link: WikiLinkInfo; resolution: LinkResolution }>>()
  private linkSources = new Map<string, Set<string>>()
  private dirtyLinkSources = new Set<string>()
  private linkResolutionPromise: Promise<void> | null = null
  private remainingScanFiles = 0
  private pendingUpdates = 0
  private linkIdentityRevision = 0
  private tagIndex = new Set<string>()
  private propertyIndex = new Map<string, Map<string, Set<string>>>()
  private frontmatterSuggestions = new Map<string, Set<string>>()
  private pathRecords = new Map<string, StoredPathMetadata>()
  private metadataRecords = new Map<string, StoredContentMetadata>()
  private readonly changeLog = new Map<string, ArchivePendingChange>()
  private archiveBase: ArchiveBaseState | null = null
  private deltaId = crypto.randomUUID()
  private lastExportedLogRevision = 0
  private nextLogRevision = 1
  private readonly archivePath: string
  private readonly autoExportDelay: number
  private readonly autoExportMinInterval: number
  private cacheExportPromise: Promise<void> | null = null
  private archiveSavePromise: Promise<MetadataCacheArchiveResult> | null = null
  private archiveSaveRequested = false
  private cacheLoaded = false
  private autoExportTimer: ReturnType<typeof setTimeout> | null = null
  private lastArchiveExportAt = 0
  private updateQueue: Promise<void> = Promise.resolve()
  private readonly foregroundUpdates: PendingForegroundUpdate[] = []
  private foregroundDrainScheduled = false
  private rebuildRunning = false
  private rebuildPromise: Promise<void> | null = null
  private readonly preparedEditorMetadata = new Map<
    string,
    PreparedEditorMetadata
  >()
  private updateGeneration = 0
  private scanVersion = 0
  private preferWorkerForNextRebuild = false
  private metadataWorker: MetadataWorker | null = null
  private disposed = false
  private initializationComplete = false
  private initializationError: unknown = null
  private readonly readyWaiters = new Set<{ resolve: () => void; reject: (error: unknown) => void }>()
  /** True after the first full scan and its derived indexes are complete. */
  get initialized(): boolean { return this.initializationComplete }
  getIndexingStatus(): MetadataIndexingStatus {
    return {
      initialized: this.initialized,
      phase: this.disposed ? 'disposed' : this.linkResolutionPromise ? 'resolving' :
        this.rebuildRunning ? 'scanning' : this.pendingUpdates || this.foregroundUpdates.length ? 'updating' : 'idle',
      remainingScanFiles: this.disposed ? 0 : this.remainingScanFiles,
      pendingUpdates: this.disposed ? 0 : this.pendingUpdates + this.foregroundUpdates.length,
      pendingLinkSources: this.disposed ? 0 : this.dirtyLinkSources.size,
    }
  }
  private resolutionPending = false

  private constructor(vault: Vault, options: MetadataCacheOptions) {
    super()
    this.vault = vault
    this.archivePath = options.archivePath ?? DEFAULT_METADATA_CACHE_PATH
    this.autoExportDelay = Math.max(
      0,
      options.autoExportDelay ?? AUTO_EXPORT_DELAY,
    )
    this.autoExportMinInterval = Math.max(
      0,
      options.autoExportMinInterval ?? AUTO_EXPORT_MIN_INTERVAL,
    )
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
      vault.on('rescan', () => {
        void this.rebuild()
      }),
    ]
  }

  /**
   * Creates the cache for one initialized Vault and restores its local archive
   * before exposing the service to the rest of the App.
   */
  static async create(
    vault: Vault,
    options: MetadataCacheOptions = {},
  ): Promise<MetadataCache> {
    const cache = new MetadataCache(vault, options)
    try {
      await cache.restoreLocalCache()
      return cache
    } catch (error) {
      cache.dispose()
      throw error
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.initializationComplete = false
    this.rejectReadyWaiters(new Error('MetadataCache 已关闭'))
    this.scanVersion++
    this.updateGeneration++
    if (this.autoExportTimer !== null) clearTimeout(this.autoExportTimer)
    this.autoExportTimer = null
    this.unsubscribeVaultEvents()
    this.resolveForegroundUpdates()
    this.metadataWorker?.dispose()
    this.metadataWorker = null
    this.preparedEditorMetadata.clear()
    this.clearArchiveState()
    this.lastArchiveExportAt = 0
    this.clear()
  }

  async flush(): Promise<void> {
    if (this.autoExportTimer !== null) {
      clearTimeout(this.autoExportTimer)
      this.autoExportTimer = null
    }
    await this.updateQueue
    await this.persistCache()
  }

  whenIdle(): Promise<void> {
    return this.updateQueue
  }

  /** Only waits for first initialization; App owns starting the scan. */
  whenReady(): Promise<void> {
    if (this.disposed) return Promise.reject(new Error('MetadataCache 已关闭'))
    if (this.initialized) return Promise.resolve()
    if (this.initializationError) return Promise.reject(this.initializationError)
    return new Promise((resolve, reject) => this.readyWaiters.add({ resolve, reject }))
  }

  private rejectReadyWaiters(error: unknown): void {
    for (const waiter of this.readyWaiters) waiter.reject(error)
    this.readyWaiters.clear()
  }

  /** Includes Vault events and foreground edits queued while waiting. */
  async whenSettled(): Promise<void> {
    while (!this.disposed) {
      await this.vault.whenSettled()
      const queue = this.updateQueue
      await queue
      await this.linkResolutionPromise
      if (queue === this.updateQueue && this.foregroundUpdates.length === 0 && !this.linkResolutionPromise) return
    }
  }

  /** Restores HEAD/checkpoint/deltas while the service is being created. */
  private async restoreLocalCache(): Promise<void> {
    const head = await readMetadataArchiveHead(this.vault, this.archivePath)
    let restored = false
    if (head) {
      try {
        const snapshot = await loadArchiveDocuments(
          await readMetadataArchiveDocuments(
            this.vault,
            this.archivePath,
            head,
            { validateEntry: isMetadataArchiveEntry },
          ),
          { validateEntry: isMetadataArchiveEntry },
        )
        this.applyArchiveSnapshot(snapshot)
        restored = true
      } catch (error) {
        if (!(error instanceof ArchiveFormatError)) throw error
        this.clearArchiveState()
        await clearMetadataArchive(this.vault, this.archivePath)
      }
    }
    // Without a valid archive, the first metadata pass is a cold rebuild and
    // should keep Markdown parsing off the UI thread.
    this.preferWorkerForNextRebuild = !restored
    await this.reloadStoredCache()
  }

  /**
   * User-initiated cache export. Coalesces repeated clicks and publishes status;
   * the application decides how to present it.
   */
  exportCache(): Promise<void> {
    if (this.cacheExportPromise) return this.cacheExportPromise
    const pending = this.save()
      .then(({ generation }) => {
        this.trigger('export-status', `Metadata Cache 已导出到 .cnote（第 ${generation} 代）`)
      })
      .catch((error) => {
        const detail = error instanceof Error ? error.message : String(error)
        console.error('Metadata cache export failed:', error)
        this.trigger('export-status', `Metadata Cache 导出失败：${detail}`)
      })
      .finally(() => {
        if (this.cacheExportPromise === pending) this.cacheExportPromise = null
      })
    this.cacheExportPromise = pending
    return pending
  }

  /** Persists Maps for lifecycle and sync callers without UI feedback. */
  save(): Promise<MetadataCacheArchiveResult> {
    this.archiveSaveRequested = true
    if (this.archiveSavePromise) return this.archiveSavePromise
    const pending = this.saveUntilCurrent().finally(() => {
      if (this.archiveSavePromise === pending) this.archiveSavePromise = null
    })
    this.archiveSavePromise = pending
    return pending
  }

  private async saveUntilCurrent(): Promise<MetadataCacheArchiveResult> {
    let result: MetadataCacheArchiveResult | null = null
    do {
      this.archiveSaveRequested = false
      await this.flush()
      result = await withMetadataArchiveLock(
        this.vault,
        () => this.exportArchive(),
      )
      this.lastArchiveExportAt = Date.now()
    } while (this.archiveSaveRequested && !this.disposed)
    return result
  }

  /** Imports a synchronized archive and rebuilds all derived runtime data. */
  async reload(): Promise<MetadataCacheArchiveResult | null> {
    await this.updateQueue
    await this.persistCache()
    return withMetadataArchiveLock(this.vault, async () => {
      const head = await readMetadataArchiveHead(this.vault, this.archivePath)
      if (!head) return null
      try {
        const snapshot = await this.readArchiveSnapshot(head)
        this.applyArchiveSnapshot(snapshot)
        await this.reloadStoredCache()
        return archiveResult(snapshot)
      } catch (error) {
        if (!(error instanceof ArchiveFormatError)) throw error
        await clearMetadataArchive(this.vault, this.archivePath)
        this.archiveBase = null
        return null
      }
    })
  }

  /** Rebuilds runtime path and metadata Maps after an archive import. */
  private async reloadStoredCache(): Promise<void> {
    await this.updateQueue
    this.cacheLoaded = false
    this.clear()
    await this.loadCache()
    this.resolutionPending = false
    this.trigger('resolved')
  }

  /** Stops publishing the remainder of an in-progress full metadata pass. */
  cancelRebuild(): void {
    this.scanVersion++
    if (!this.initialized) {
      this.initializationError = new Error('MetadataCache 初始化已取消')
      this.rejectReadyWaiters(this.initializationError)
    }
  }

  /** Revalidates and caches one file without scanning the rest of the Vault. */
  async refreshFile(path: string): Promise<void> {
    if (this.disposed) return
    await this.vault.whenReady()
    await this.loadCache()
    await this.enqueueForegroundUpdate(() => this.refreshPath(path))
  }

  /**
   * Writes an editor snapshot while making its already-parsed metadata
   * available to the Vault modify handler. The normal event path remains the
   * single place that commits path metadata and rebuilds derived links.
   */
  async writeEditorFile(
    path: string,
    content: string,
    snapshot: EditorMetadataSnapshot,
    expectedContentHash?: string,
  ): Promise<string> {
    const token = Symbol(path)
    const contentHash = await hashText(content)
    const prepared: PreparedEditorMetadata = {
      token,
      size: new TextEncoder().encode(content).byteLength,
      metadata: {
        contentHash,
        frontmatter: snapshot.frontmatter,
        aliases: extractAliases(snapshot.frontmatter.aliases),
        links: snapshot.links,
        tags: snapshot.tags,
        tagReferences: snapshot.tagReferences,
        lists: snapshot.lists,
      },
    }
    this.preparedEditorMetadata.set(path, prepared)
    try {
      await this.vault.writeText(path, content, {
        expectedContentHash,
        contentHash,
      })
      await this.updateQueue
      return contentHash
    } finally {
      if (this.preparedEditorMetadata.get(path)?.token === token)
        this.preparedEditorMetadata.delete(path)
    }
  }

  /**
   * Accepts the exact text already read by an editor. The supplied hash is
   * reused as both the editor baseline and metadata content identity, so a
   * cache correction never rereads or rehashes the file.
   */
  async acceptFileContent(
    path: string,
    content: string,
    contentHash: string,
  ): Promise<void> {
    if (this.disposed || !isMarkdownPath(path)) return
    if (!this.cacheLoaded) await this.loadCache()
    const parser = this.createParser()
    await this.enqueueForegroundUpdate(() => {
      if (this.disposed) return
      const current = this.files.get(path)
      if (!current) return
      if (
        current.contentHash === contentHash &&
        this.contents.has(contentHash)
      ) return

      let metadata = this.contents.get(contentHash)
      if (!metadata) {
        metadata = parser.parse(content, contentHash)
        this.contents.set(contentHash, metadata)
      }

      this.commitPathMetadata({
        ...current,
        size: new TextEncoder().encode(content).byteLength,
        contentHash,
      }, metadata)
      this.rebuildDerivedIndexes()
      this.garbageCollect()
      this.scheduleAutoExport()
    })
  }

  rebuild(options: MetadataRebuildOptions = {}): Promise<void> {
    if (this.disposed) return Promise.resolve()
    if (options.preferWorker) this.preferWorkerForNextRebuild = true
    if (this.rebuildPromise) return this.rebuildPromise
    if (!this.initialized) this.initializationError = null
    const pending = this.enqueueUpdate(async () => {
      const preferWorker = this.preferWorkerForNextRebuild
      this.preferWorkerForNextRebuild = false
      await this.performRebuild(preferWorker)
    })
      .finally(() => {
        if (this.rebuildPromise === pending) this.rebuildPromise = null
      })
    this.rebuildPromise = pending
    return pending
  }

  private async performRebuild(preferWorker = false): Promise<void> {
    if (this.disposed) return
    this.rebuildRunning = true
    const vault = this.vault
    try {
      await vault.whenReady()
      await this.loadCache()
      await this.drainForegroundUpdates()
      const parser = this.createParser()

      const version = ++this.scanVersion
      const nextPaths = new Set<string>()
      let changed = false
      await vault.whenSettled()
      const entries = vault.getFiles()
      this.remainingScanFiles = entries.length

      for (const entry of entries) {
        if (version !== this.scanVersion) return
        const stat = entry.stat
        if (stat.kind !== 'file') continue
        nextPaths.add(entry.path)
        changed =
          (await this.cacheFile(
            vault,
            entry.path,
            stat,
            parser,
            preferWorker,
          )) || changed
        // A foreground file open only waits for the current scan item. Its
        // exact snapshot is committed before the scan continues.
        await this.drainForegroundUpdates()
        this.remainingScanFiles--
      }

      for (const path of [...this.files.keys()]) {
        if (!nextPaths.has(path)) {
          this.removePathData(path)
          this.trigger('deleted', path)
          changed = true
        }
      }
      if (!changed) {
        if (this.garbageCollect()) {
          await this.persistCache()
          this.scheduleAutoExport()
        }
        await this.flushLinkIndexes()
        this.markInitialized()
        return
      }
      this.rebuildDerivedIndexes()
      await this.flushLinkIndexes()
      this.garbageCollect()
      await this.persistCache()
      this.scheduleAutoExport()
      this.markInitialized()
    } finally {
      await this.drainForegroundUpdates()
      this.rebuildRunning = false
      this.remainingScanFiles = 0
      // Foreground edits can arrive during persistence or an unchanged scan.
      if (!this.disposed && this.dirtyLinkSources.size > 0) {
        await this.flushLinkIndexes()
      }
      if (this.foregroundUpdates.length > 0)
        this.scheduleForegroundDrain()
    }
  }

  /** Returns parsed metadata by Vault path. Content hashes stay private. */
  get(path: string): CachedMetadata | null {
    return this.pathMetadata.get(path) ?? null
  }

  has(path: string): boolean {
    return this.pathMetadata.has(path)
  }

  entries(): Array<readonly [string, CachedMetadata]> {
    return [...this.pathMetadata.entries()]
  }

  values(): CachedMetadata[] {
    return [...this.pathMetadata.values()]
  }

  /** 当前 Vault 中出现过的标签及其层级前缀。 */
  getTags(): string[] {
    return [...this.tagIndex].sort((left, right) =>
      left.localeCompare(right, 'zh-CN'))
  }

  /** List 内联字段中已经使用过的规范化 key。 */
  getPropertyKeys(): string[] {
    return [...this.propertyIndex.keys()].sort((left, right) =>
      left.localeCompare(right))
  }

  /** 已解析 List 内联字段中某个 key 使用过的值。 */
  getPropertyValues(property: string): string[] {
    const values = this.propertyIndex.get(normalizePropertyKey(property))
    if (!values) return []
    return [...values.keys()].sort((left, right) =>
      left.localeCompare(right, 'zh-CN'))
  }

  /** 倒排索引的内容身份副本；调用方不能修改内部 Set。 */
  getPropertyContentHashes(property: string, value: string): string[] {
    const hashes = this.propertyIndex
      .get(normalizePropertyKey(property))
      ?.get(normalizePropertyValue(value))
    return hashes ? [...hashes].sort() : []
  }

  /** 把内容身份解析回当前 Vault 路径，供 Base 等批量展示。 */
  getPropertyPaths(property: string, value: string): string[] {
    const hashes = new Set(this.getPropertyContentHashes(property, value))
    if (hashes.size === 0) return []
    return [...this.files.values()]
      .filter((file) =>
        typeof file.contentHash === 'string' && hashes.has(file.contentHash))
      .map((file) => file.path)
      .sort((left, right) => left.localeCompare(right))
  }

  getFile(path: string): CachedFile | null {
    const file = this.files.get(path)
    return file ? publicFile(file) : null
  }

  getFiles(): CachedFile[] {
    return [...this.files.values()].map(publicFile)
  }

  getFrontmatterKeys(): string[] {
    return [...this.frontmatterSuggestions.keys()].sort((a, b) => a.localeCompare(b))
  }

  getFrontmatterValues(property: string): string[] {
    return [...(this.frontmatterSuggestions.get(property) ?? [])].sort((a, b) => a.localeCompare(b, 'zh-CN'))
  }

  private queryRevision = 0

  getQueryRevision(): number { return this.queryRevision }

  protected override trigger<K extends keyof MetadataCacheEvents>(name: K, ...args: Parameters<MetadataCacheEvents[K]>): void {
    this.queryRevision++
    super.trigger(name, ...args)
  }

  /** Runtime-only path revision for render caches; content identity stays private. */
  getRevision(path: string): number {
    return this.revisions.get(path) ?? 0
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

  getOutgoingLinks(path: string) {
    const entries = this.outgoing.get(path) ?? []
    return structuredClone({
      resolved: entries.filter(entry => entry.resolution.kind === 'resolved'),
      unresolved: entries.filter(entry => entry.resolution.kind !== 'resolved'),
    })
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
        aliases: this.pathMetadata.get(file.path)?.aliases,
      }
    }
    return out
  }

  resolveLink(target: string, sourcePath?: string): LinkResolution {
    const raw = target.trim()
    if (!raw) return { kind: 'missing' }
    const withoutAnchor = resolveRelativeWikiTarget(raw.split('#', 1)[0], sourcePath)
    if (withoutAnchor === null) return { kind: 'missing' }
    const candidates = new Map<string, LinkCandidate>()
    const add = (
      paths: Iterable<string> | undefined,
      via: LinkCandidate['via'],
    ) => {
      if (!paths) return
      for (const path of paths) candidates.set(path, { path, via })
    }

    const exactPath = this.canonicalLinkPath(withoutAnchor)
    if (this.files.has(exactPath))
      return { kind: 'resolved', path: exactPath, via: 'path' }

    if (/^\.\.?\//.test(raw)) return { kind: 'missing' }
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

  private createParser(): MetadataContentParser {
    return createMetadataContentParser()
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
      await this.performRebuild()
      return
    }
    const previousRevision = this.revisions.get(path)
    const changed = await this.cacheFile(vault, path, stat, parser)
    if (this.disposed) return
    if (!changed) return
    this.resolutionPending = true
    if (this.revisions.get(path) === previousRevision) this.trigger('changed', path)
    this.rebuildDerivedIndexes()
    this.garbageCollect()
    this.scheduleAutoExport()
  }

  private async renamePath(oldPath: string, newPath: string): Promise<void> {
    this.deletePath(oldPath, true)
    await this.refreshPath(newPath)
  }

  private async cacheFile(
    vault: Vault,
    path: string,
    stat: FileStat,
    parser: MetadataContentParser,
    preferWorker = false,
  ): Promise<boolean> {
    const file = this.buildCachedFile(path, stat)
    const previous = this.files.get(path)
    // The catalog alone establishes a link target. Preserve imported metadata
    // when available, but never fetch a sparse file just to discover its name.
    if (stat.availability === 'remote') {
      if (previous) return false
      this.commitPathMetadata(file)
      return true
    }
    const markdownPath = isMarkdownPath(path)
    const prepared = markdownPath
      ? this.preparedEditorMetadata.get(path)
      : undefined
    const cachedHash = this.contentHashForStat(path, stat)
    if (cachedHash && !prepared) file.contentHash = cachedHash
    if (
      !prepared &&
      previous?.mtime === file.mtime &&
      previous.size === file.size &&
      previous.sourceRevision === file.sourceRevision &&
      this.pathMetadata.has(path) === markdownPath &&
      (!markdownPath ||
        (typeof previous.contentHash === 'string' &&
          this.contents.has(previous.contentHash)))
    ) {
      return false
    }

    if (!markdownPath) {
      this.commitPathMetadata(file)
      return true
    }

    if (prepared?.size === file.size) {
      this.preparedEditorMetadata.delete(path)
      file.contentHash = prepared.metadata.contentHash
      const metadata = this.contents.get(file.contentHash) ?? prepared.metadata
      this.contents.set(file.contentHash, metadata)
      if (
        previous?.contentHash === file.contentHash &&
        this.pathMetadata.has(path)
      ) {
        this.files.set(path, file)
        return true
      }
      this.commitPathMetadata(file, metadata)
      return true
    }

    if (file.contentHash) {
      const cached = this.contents.get(file.contentHash)
      if (cached) {
        this.commitPathMetadata(file, cached)
        return true
      }
    }

    const content = await vault.read(path)
    if (this.disposed) return false
    const contentHash = await hashText(content)
    if (this.disposed) return false
    file.contentHash = contentHash
    if (previous?.contentHash === contentHash && this.pathMetadata.has(path)) {
      this.files.set(path, file)
      return true
    }

    let metadata = this.contents.get(file.contentHash)
    if (!metadata) {
      const parsedMetadata = preferWorker
        ? await this.getMetadataWorker().parse(content, file.contentHash)
        : parser.parse(content, file.contentHash)
      if (!parsedMetadata || this.disposed) return false
      if (
        preferWorker &&
        !sameFileIdentity(stat, await vault.stat(path))
      ) return false
      metadata = parsedMetadata
      this.contents.set(file.contentHash, metadata)
    }
    this.commitPathMetadata(file, metadata)
    return true
  }

  /** Adds content metadata before atomically switching the runtime path view. */
  private commitPathMetadata(
    file: InternalCachedFile,
    metadata?: StoredContentMetadata,
  ): void {
    const previousKeys = this.linkIdentityKeys(file.path)
    this.removePathData(file.path, false)
    this.files.set(file.path, file)
    this.revisions.set(file.path, this.nextRevision++)
    this.addToMap(this.byName, normalizeKey(file.name), file.path)
    this.addToMap(this.byStem, normalizeKey(file.stem), file.path)
    if (!metadata) {
      this.invalidateLinkIdentity(previousKeys, this.linkIdentityKeys(file.path))
      return
    }
    const cached: CachedMetadata = {
      path: file.path,
      frontmatter: metadata.frontmatter,
      aliases: metadata.aliases,
      links: metadata.links,
      tags: metadata.tags,
      tagReferences: metadata.tagReferences,
      lists: metadata.lists,
    }
    this.pathMetadata.set(file.path, cached)
    for (const alias of cached.aliases)
      this.addToMap(this.byAlias, normalizeKey(alias), file.path)
    this.invalidateLinkIdentity(previousKeys, this.linkIdentityKeys(file.path))
    this.trigger('changed', file.path)
  }

  private deletePath(path: string, preserveContent = false): boolean {
    const prefix = `${path}/`
    let changed = false
    for (const filePath of [...this.files.keys()]) {
      if (filePath === path || filePath.startsWith(prefix)) {
        this.removePathData(filePath)
        changed = true
      }
    }
    if (!changed) return false
    this.trigger('deleted', path)
    this.rebuildDerivedIndexes()
    if (!preserveContent) this.garbageCollect()
    this.scheduleAutoExport()
    return true
  }

  private removePathData(path: string, invalidateIdentity = true): void {
    if (invalidateIdentity) this.invalidateLinkIdentity(this.linkIdentityKeys(path), new Set())
    this.dirtyLinkSources.add(path)
    const file = this.files.get(path)
    if (file) {
      this.removeFromMap(this.byName, normalizeKey(file.name), path)
      this.removeFromMap(this.byStem, normalizeKey(file.stem), path)
      this.files.delete(path)
    }
    const md = this.pathMetadata.get(path)
    if (md) {
      for (const alias of md.aliases)
        this.removeFromMap(this.byAlias, normalizeKey(alias), path)
      this.pathMetadata.delete(path)
    }
    this.revisions.delete(path)
  }

  private clear(): void {
    this.files.clear()
    this.contents.clear()
    this.pathMetadata.clear()
    this.revisions.clear()
    this.nextRevision = 1
    this.byStem.clear()
    this.byName.clear()
    this.byAlias.clear()
    this.resolvedLinks.clear()
    this.unresolvedLinks.clear()
    this.backlinks.clear()
    this.outgoing.clear()
    this.linkSources.clear()
    this.dirtyLinkSources.clear()
    this.tagIndex.clear()
    this.propertyIndex.clear()
    this.frontmatterSuggestions.clear()
  }

  private enqueueUpdate(task: () => void | Promise<void>): Promise<void> {
    const generation = this.updateGeneration
    this.pendingUpdates++
    const pending = this.updateQueue
      .then(async () => {
        if (this.disposed || generation !== this.updateGeneration) return
        await task()
        await this.flushLinkIndexes()
      })
      .catch((error) => {
        if (!this.initialized) {
          this.initializationError = error
          this.rejectReadyWaiters(error)
        }
        console.error('Metadata cache update failed:', error)
      })
      .then(() => {
        this.pendingUpdates--
        if (!this.disposed && pending === this.updateQueue && this.resolutionPending) {
          this.resolutionPending = false
          if (this.initialized) {
            for (const waiter of this.readyWaiters) waiter.resolve()
            this.readyWaiters.clear()
          }
          this.trigger('resolved')
        }
      })
    this.updateQueue = pending
    return this.updateQueue
  }

  private enqueueForegroundUpdate(
    task: () => void | Promise<void>,
  ): Promise<void> {
    if (this.disposed) return Promise.resolve()
    const generation = this.updateGeneration
    const pending = new Promise<void>((resolve) => {
      this.foregroundUpdates.push({ generation, task, resolve })
    })
    if (!this.rebuildRunning) this.scheduleForegroundDrain()
    return pending
  }

  private scheduleForegroundDrain(): void {
    if (this.disposed || this.foregroundDrainScheduled) return
    this.foregroundDrainScheduled = true
    void this.enqueueUpdate(async () => {
      this.foregroundDrainScheduled = false
      await this.drainForegroundUpdates()
    }).finally(() => {
      if (
        !this.disposed &&
        !this.rebuildRunning &&
        this.foregroundUpdates.length > 0
      )
        this.scheduleForegroundDrain()
    })
  }

  private async drainForegroundUpdates(): Promise<void> {
    while (this.foregroundUpdates.length > 0) {
      const pending = this.foregroundUpdates.shift()
      if (!pending) return
      try {
        if (
          !this.disposed &&
          pending.generation === this.updateGeneration
        )
          {
            await pending.task()
            if (!this.rebuildRunning) await this.flushLinkIndexes()
          }
      } catch (error) {
        console.error('Metadata cache foreground update failed:', error)
      } finally {
        pending.resolve()
      }
    }
  }

  private resolveForegroundUpdates(): void {
    this.foregroundDrainScheduled = false
    for (const pending of this.foregroundUpdates.splice(0)) pending.resolve()
  }

  private unsubscribeVaultEvents(): void {
    for (const unsub of this.unsubscribers) unsub()
    this.unsubscribers = []
  }

  private buildCachedFile(path: string, stat: FileStat): InternalCachedFile {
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
    const cached = this.files.get(path)
    if (
      !cached ||
      stat.kind !== 'file' ||
      cached.mtime !== stat.mtime ||
      cached.size !== stat.size
    )
      return null
    return cached.contentHash ?? null
  }

  private getMetadataWorker(): MetadataWorker {
    this.metadataWorker ??= new MetadataWorker()
    return this.metadataWorker
  }

  private canonicalLinkPath(target: string): string {
    const name = basename(target)
    return name.lastIndexOf('.') > 0 ? target : `${target}.md`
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

  private rebuildDerivedIndexes(): void {
    this.tagIndex.clear()
    this.propertyIndex.clear()
    this.frontmatterSuggestions.clear()

    for (const metadata of this.pathMetadata.values()) {
      for (const [key, raw] of Object.entries(metadata.frontmatter)) {
        const values = this.frontmatterSuggestions.get(key) ?? new Set<string>()
        for (const value of Array.isArray(raw) ? raw : [raw]) {
          if (['string', 'number', 'boolean'].includes(typeof value) && String(value).trim())
            values.add(String(value))
        }
        this.frontmatterSuggestions.set(key, values)
      }
      for (const rawTag of metadata.tags) {
        const parts = rawTag.split('/').map((part) => part.trim()).filter(Boolean)
        let tag = ''
        for (const part of parts) {
          tag = tag ? `${tag}/${part}` : part
          this.tagIndex.add(tag)
        }
      }
    }

    const referencedHashes = new Set(
      [...this.files.values()].flatMap((file) =>
        file.contentHash ? [file.contentHash] : []),
    )
    for (const contentHash of referencedHashes) {
      const metadata = this.contents.get(contentHash)
      if (!metadata) continue
      for (const item of metadata.lists) {
        for (const [rawKey, rawValue] of Object.entries(item.fields)) {
          const key = normalizePropertyKey(rawKey)
          const value = normalizePropertyValue(rawValue)
          if (!key || !value) continue
          const values = this.propertyIndex.get(key) ??
            new Map<string, Set<string>>()
          const hashes = values.get(value) ?? new Set<string>()
          hashes.add(contentHash)
          values.set(value, hashes)
          this.propertyIndex.set(key, values)
        }
      }
    }
  }

  private markInitialized(): void {
    if (this.disposed || this.initialized) return
    this.initializationComplete = true
    this.resolutionPending = true
  }

  private linkIdentityKeys(path: string): Set<string> {
    const file = this.files.get(path)
    if (!file) return new Set()
    return new Set([
      path, path.endsWith('.md') ? path.slice(0, -3) : path,
      file.name, file.stem, ...(this.pathMetadata.get(path)?.aliases ?? []),
    ].map(normalizeKey))
  }

  private invalidateLinkIdentity(before: Set<string>, after: Set<string>): void {
    for (const key of new Set([...before, ...after])) {
      if (before.has(key) === after.has(key)) continue
      this.linkIdentityRevision++
      for (const source of this.linkSources.get(key) ?? []) this.dirtyLinkSources.add(source)
    }
  }

  /** Recheck only changed sources and sources mentioning a changed name/alias. */
  private flushLinkIndexes(): Promise<void> {
    if (this.linkResolutionPromise) return this.linkResolutionPromise
    if (this.disposed || !this.dirtyLinkSources.size) return Promise.resolve()
    const pending = Promise.resolve().then(() => this.runLinkResolution()).finally(() => {
      if (this.linkResolutionPromise === pending) this.linkResolutionPromise = null
    })
    this.linkResolutionPromise = pending
    return pending
  }

  private async runLinkResolution(): Promise<void> {
    const generation = this.updateGeneration
    const resolved: string[] = []
    let processed = 0
    if (this.dirtyLinkSources.size) this.resolutionPending = true
    while (this.dirtyLinkSources.size) {
      const source = this.dirtyLinkSources.values().next().value!
      if (this.disposed || generation !== this.updateGeneration) return
      const metadata = this.pathMetadata.get(source)
      const identityRevision = this.linkIdentityRevision
      const entries: Array<{ link: WikiLinkInfo; resolution: LinkResolution }> = []
      for (const link of metadata?.links ?? []) {
        entries.push({ link, resolution: this.resolveLink(link.target, source) })
        if (entries.length % LINK_BATCH_REFERENCES === 0) {
          await new Promise<void>(resolve => setTimeout(resolve, 0))
          if (this.disposed || generation !== this.updateGeneration) return
        }
      }
      // A foreground snapshot or name update can arrive while yielding.
      // Keep the source queued and recompute before publishing stale results.
      if (this.pathMetadata.get(source) !== metadata || identityRevision !== this.linkIdentityRevision) continue
      for (const { link, resolution } of this.outgoing.get(source) ?? []) {
        this.removeFromMap(this.linkSources, normalizeKey(resolveRelativeWikiTarget(link.target.trim().split('#', 1)[0], source) ?? link.target), source)
        if (resolution.kind === 'resolved') {
          const incoming = this.backlinks.get(resolution.path)
          incoming?.delete(source)
          if (incoming?.size === 0) this.backlinks.delete(resolution.path)
        } else this.removeFromMap(this.unresolvedLinks, normalizeKey(link.target), source)
      }
      this.outgoing.delete(source)
      this.resolvedLinks.delete(source)
      if (metadata) {
        resolved.push(source)
        this.outgoing.set(source, entries)
      }
      for (const { link, resolution } of entries) {
        this.addToMap(this.linkSources, normalizeKey(resolveRelativeWikiTarget(link.target.trim().split('#', 1)[0], source) ?? link.target), source)
        if (resolution.kind !== 'resolved') {
          this.addToMap(this.unresolvedLinks, normalizeKey(link.target), source)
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
      this.dirtyLinkSources.delete(source)
      if (++processed % LINK_BATCH_SOURCES === 0 && this.dirtyLinkSources.size) {
        await new Promise<void>(resolve => setTimeout(resolve, 0))
        if (this.disposed || generation !== this.updateGeneration) return
      }
    }
    this.dirtyLinkSources.clear()
    for (const source of resolved) this.trigger('resolve', source)
  }

  private async loadCache(): Promise<void> {
    if (this.cacheLoaded) return
    this.cacheLoaded = true
    const files = [...this.pathRecords.values()].sort(
      (left, right) => left.path.localeCompare(right.path),
    )
    const contents = [...this.metadataRecords.values()]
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
      this.commitPathMetadata(file, metadata)
    }
    this.rebuildDerivedIndexes()
    await this.flushLinkIndexes()
  }

  private scheduleAutoExport(): void {
    if (this.disposed) return
    if (this.autoExportTimer !== null) clearTimeout(this.autoExportTimer)
    const sinceLastSave = Date.now() - this.lastArchiveExportAt
    const delay = Math.max(
      this.autoExportDelay,
      this.autoExportMinInterval - sinceLastSave,
    )
    this.autoExportTimer = setTimeout(() => {
      this.autoExportTimer = null
      void this.save().catch((error) => {
        console.error('Metadata cache auto-export failed:', error)
        this.scheduleAutoExport()
      })
    }, delay)
    const timer = this.autoExportTimer as unknown as { unref?: () => void }
    timer.unref?.()
  }

  private async persistCache(journal = true): Promise<void> {
    if (!this.cacheLoaded) return
    if (this.autoExportTimer !== null) {
      clearTimeout(this.autoExportTimer)
      this.autoExportTimer = null
    }
    this.garbageCollect()

    // Content-addressed values are installed before path references switch.
    // Both replacements are synchronous, so archive capture cannot observe a
    // path that points at metadata which has not been installed yet.
    replaceRecords(
      this.metadataRecords,
      new Map(
        [...this.contents.values()]
          .sort((left, right) =>
            left.contentHash.localeCompare(right.contentHash))
          .map((metadata) => [metadata.contentHash, metadata]),
      ),
      journal
        ? (key, operation) => this.recordChange('metadata', key, operation)
        : null,
    )
    replaceRecords(
      this.pathRecords,
      new Map(
        [...this.files.values()]
          .map(
            (file): StoredPathMetadata => ({
              path: file.path,
              mtime: file.mtime,
              size: file.size,
              ...(file.contentHash ? { hash: file.contentHash } : {}),
            }),
          )
          .sort((left, right) => left.path.localeCompare(right.path))
          .map((entry) => [entry.path, entry]),
      ),
      journal
        ? (key, operation) => this.recordChange('path', key, operation)
        : null,
    )
  }

  private async exportArchive(): Promise<MetadataCacheArchiveResult> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const head = await readMetadataArchiveHead(this.vault, this.archivePath)
      let output
      try {
        output = await prepareArchiveExport(
          this.captureArchive(),
          head ? { head } : null,
          { validateEntry: isMetadataArchiveEntry },
        )
      } catch (error) {
        if (error instanceof ArchiveBaseMismatchError && head) {
          this.applyArchiveSnapshot(await this.readArchiveSnapshot(head))
          continue
        }
        if (error instanceof ArchiveFormatError) {
          await clearMetadataArchive(this.vault, this.archivePath)
          this.resetArchiveBase()
          continue
        }
        throw error
      }
      if (!(await publishMetadataArchive(
        this.vault,
        this.archivePath,
        output,
      ))) continue
      this.acknowledgeArchive(output.token)
      return archiveResult(output.snapshot)
    }
    throw new Error('Metadata cache HEAD changed repeatedly during export')
  }

  private readArchiveSnapshot(
    head: string,
  ): Promise<IncrementalArchiveSnapshot> {
    return readMetadataArchiveDocuments(
      this.vault,
      this.archivePath,
      head,
      { validateEntry: isMetadataArchiveEntry },
    ).then((documents) =>
      loadArchiveDocuments(documents, {
        validateEntry: isMetadataArchiveEntry,
      }))
  }

  private captureArchive(): ArchiveCapture {
    const entries: ArchiveEntry[] = [
      ...[...this.metadataRecords].map(([key, value]) => ({
        collection: 'metadata',
        key,
        value,
      })),
      ...[...this.pathRecords].map(([key, value]) => ({
        collection: 'path',
        key,
        value,
      })),
    ]
    return {
      collections: ['metadata', 'path'],
      entries,
      pending: [...this.changeLog.values()],
      base: this.archiveBase ? { ...this.archiveBase } : null,
      deltaId: this.deltaId,
      lastExportedRevision: this.lastExportedLogRevision,
    }
  }

  private applyArchiveSnapshot(snapshot: IncrementalArchiveSnapshot): void {
    const paths = new Map<string, StoredPathMetadata>()
    const metadata = new Map<string, StoredContentMetadata>()
    for (const entry of snapshot.entries) {
      if (!isMetadataArchiveEntry(entry))
        throw new ArchiveFormatError('Invalid metadata cache entry')
      if (entry.collection === 'path')
        paths.set(entry.key, entry.value as StoredPathMetadata)
      else metadata.set(entry.key, entry.value as StoredContentMetadata)
    }

    // Remote data becomes the new base; unexported local changes are replayed.
    for (const change of this.changeLog.values()) {
      const target = change.collection === 'path' ? paths : metadata
      const local = change.collection === 'path'
        ? this.pathRecords
        : this.metadataRecords
      if (change.operation === 'remove') target.delete(change.key)
      else if (local.has(change.key))
        target.set(change.key, local.get(change.key) as never)
    }
    validatePathMetadataReferences(paths, metadata)
    replaceRecords(this.metadataRecords, metadata, null)
    replaceRecords(this.pathRecords, paths, null)
    this.archiveBase = archiveBaseOf(snapshot)
  }

  private acknowledgeArchive(token: ArchiveExportToken): void {
    if (token.checkpointCreated) {
      for (const change of token.changes) {
        const id = changeId(change.collection, change.key)
        if (this.changeLog.get(id)?.localRevision === change.localRevision)
          this.changeLog.delete(id)
      }
      this.deltaId = crypto.randomUUID()
      this.lastExportedLogRevision = 0
    } else {
      this.lastExportedLogRevision = token.lastExportedRevision
    }
    this.archiveBase = { ...token.base }
  }

  private recordChange(
    collection: 'path' | 'metadata',
    key: string,
    operation: ArchivePendingChange['operation'],
  ): void {
    this.changeLog.set(changeId(collection, key), {
      collection,
      key,
      operation,
      localRevision: this.nextLogRevision++,
    })
  }

  private resetArchiveBase(): void {
    this.archiveBase = null
    this.changeLog.clear()
    this.lastExportedLogRevision = 0
    this.nextLogRevision = 1
    for (const key of this.metadataRecords.keys())
      this.recordChange('metadata', key, 'set')
    for (const key of this.pathRecords.keys())
      this.recordChange('path', key, 'set')
  }

  private clearArchiveState(): void {
    this.pathRecords.clear()
    this.metadataRecords.clear()
    this.changeLog.clear()
    this.archiveBase = null
    this.lastExportedLogRevision = 0
    this.nextLogRevision = 1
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

function publicFile(file: InternalCachedFile): CachedFile {
  return {
    path: file.path,
    name: file.name,
    stem: file.stem,
    extension: file.extension,
    kind: 'file',
    mtime: file.mtime,
    size: file.size,
  }
}

function normalizePropertyKey(value: string): string {
  return value.trim().toLocaleLowerCase()
}

function normalizePropertyValue(value: string): string {
  return value.trim()
}

function sameFileIdentity(
  expected: FileStat,
  current: FileStat | null,
): boolean {
  return current?.kind === 'file' &&
    current.mtime === expected.mtime &&
    current.size === expected.size &&
    current.sourceRevision === expected.sourceRevision
}
