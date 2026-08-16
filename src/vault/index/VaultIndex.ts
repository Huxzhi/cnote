import { Events } from '../../events.ts'
import {
  basename,
  dirname,
  type FileStat,
  type ScannedVaultEntry,
  type Vault,
  type VaultDirectoryBatch,
  type VaultEntry,
} from '../vault.ts'
import {
  getVaultIndexCache,
  type VaultIndexCache,
} from './VaultIndexCache.ts'
import {
  createIndexPathFilter,
  DEFAULT_INDEX_EXCLUDE_PATTERNS,
  normalizeIndexExcludePatterns,
} from './filters.ts'
import { mapWithConcurrency, scanVault } from './scanVault.ts'
import {
  buildMaps,
  changedDirectoryState,
  classifyDirectoryChange,
  createSnapshot,
  EMPTY_DIRECTORY_CHANGE,
  isContentHash,
  mergeDirectoryChanges,
  parseSnapshot,
  retainContentHash,
  sameDirectoryEntry,
  sameEntry,
  sameFileIdentity,
  snapshotFromBatches,
  sortEntries,
  type DirectoryChange,
  type IndexedVaultEntry,
  type PersistedVaultIndexSnapshot,
} from './vaultIndexState.ts'

const SCAN_CONCURRENCY = 8
const CACHE_SAVE_DELAY = 15_000

type VaultIndexEvents = {
  /** Directories whose direct child membership, names, kinds, or order changed. */
  'structure-change': (dirs: readonly string[]) => void
  /** Existing entries whose stat or content identity changed. */
  'entry-change': (paths: readonly string[]) => void
  /** The background filesystem verification completed. */
  resolved: () => void
}

/**
 * The single source of truth for the vault directory structure.
 *
 * A persisted snapshot is restored first so readers can render immediately.
 * Filesystem verification then runs in the background and publishes directory
 * changes as they are discovered.
 */
export class VaultIndex extends Events<VaultIndexEvents> {
  private vault: Vault | null = null
  private entries = new Map<string, IndexedVaultEntry>()
  private children = new Map<string, IndexedVaultEntry[]>()
  private unsubscribers: Array<() => void> = []
  private bootstrapPromise: Promise<boolean> = Promise.resolve(false)
  private scanPromise: Promise<void> | null = null
  private indexCache: VaultIndexCache | null = null
  private cacheSaveTimer: ReturnType<typeof setTimeout> | null = null
  private cacheSavePromise: Promise<void> | null = null
  private dirRefreshes = new Map<string, Promise<DirectoryChange>>()
  private generation = 0
  private mutationGeneration = 0
  private rescanRequested = false
  private backgroundScanning = true
  private excludePatterns: string[] = [...DEFAULT_INDEX_EXCLUDE_PATTERNS]
  private pathFilter = createIndexPathFilter(this.excludePatterns)
  private ready = false
  private verified = false

  setBackgroundScanning(enabled: boolean): void {
    if (this.backgroundScanning === enabled) return
    this.backgroundScanning = enabled
    if (enabled && this.vault && !this.verified)
      void this.rebuild().catch(() => {})
  }

  isBackgroundScanningEnabled(): boolean {
    return this.backgroundScanning
  }

  getExcludePatterns(): readonly string[] {
    return [...this.excludePatterns]
  }

  setExcludePatterns(patterns: readonly string[]): void {
    const normalized = normalizeIndexExcludePatterns(patterns)
    if (
      normalized.length === this.excludePatterns.length &&
      normalized.every((pattern, index) =>
        pattern === this.excludePatterns[index])
    ) return
    const previousChildren = new Map(this.children)
    this.excludePatterns = normalized
    this.pathFilter = createIndexPathFilter(normalized)
    for (const path of [...this.entries.keys()]) {
      if (!this.pathFilter(path)) this.removeSubtree(path)
    }
    for (const [dir, children] of [...this.children]) {
      if (!this.pathFilter(dir)) {
        this.children.delete(dir)
        continue
      }
      this.children.set(
        dir,
        children.filter((entry) => this.pathFilter(entry.path)),
      )
    }
    if (!this.children.has('')) this.children.set('', [])
    this.verified = false
    this.markMutation()
    const changed = changedDirectoryState(previousChildren, this.children)
    this.publishChanges(changed)
    this.scheduleSave()
    if (this.vault && !this.scanPromise) void this.rebuild().catch(() => {})
  }

  isPathIndexed(path: string): boolean {
    return this.pathFilter(path)
  }

  setVault(vault: Vault | null): void {
    this.generation++
    this.unsubscribers.splice(0).forEach((unsubscribe) => unsubscribe())
    if (this.cacheSaveTimer !== null) clearTimeout(this.cacheSaveTimer)
    this.cacheSaveTimer = null
    this.vault = vault
    this.entries.clear()
    this.children.clear()
    this.scanPromise = null
    this.cacheSavePromise = null
    this.dirRefreshes.clear()
    this.indexCache = vault ? getVaultIndexCache(vault.cacheKey) : null
    this.ready = false
    this.verified = false
    this.rescanRequested = false
    this.mutationGeneration = 0
    if (!vault) {
      this.bootstrapPromise = Promise.resolve(false)
      return
    }

    const generation = this.generation
    this.bootstrapPromise = this.restoreSnapshot(vault, generation)
    this.unsubscribers = [
      vault.on('create', (path) => this.handlePathChange(path)),
      vault.on('delete', (path) => this.handlePathChange(path)),
      vault.on('rename', (oldPath, newPath) =>
        this.handleRename(oldPath, newPath)),
      vault.on('modify', (path) => this.handleModify(path)),
      vault.on('rescan', () => {
        this.markMutation()
        void this.rebuild().catch(() => {})
      }),
    ]
    // Cache restoration and the first verification start with the Vault session,
    // rather than waiting for FileTree or MetadataCache to request the index.
    if (this.backgroundScanning) void this.rebuild().catch(() => {})
  }

  dispose(): void {
    this.setVault(null)
  }

  isReady(): boolean {
    return this.ready
  }

  /**
   * Resolves after a valid cache was restored. With no cache, waits for the first
   * scan so non-visual consumers never observe a permanently empty index.
   */
  async ensureReady(): Promise<void> {
    const restored = await this.bootstrapPromise
    if (restored || this.ready) return
    await (this.scanPromise ?? this.rebuild())
  }

  /** Waits until background verification, including a mutation-triggered retry, settles. */
  async whenSettled(): Promise<void> {
    await this.bootstrapPromise
    if (this.verified && !this.scanPromise) return
    do {
      await (this.scanPromise ?? this.rebuild())
    } while (this.scanPromise)
  }

  rebuild(): Promise<void> {
    if (this.scanPromise) return this.scanPromise
    const vault = this.vault
    if (!vault) return Promise.resolve()
    const generation = this.generation
    const mutationGeneration = this.mutationGeneration
    const scan = this.bootstrapPromise.then(() =>
      this.scan(vault, generation, mutationGeneration))
    this.scanPromise = scan
    void scan.then(
      () => this.finishScan(scan),
      () => this.finishScan(scan),
    )
    return scan
  }

  getEntries(): IndexedVaultEntry[] {
    return [...this.entries.values()]
  }

  getEntry(path: string): IndexedVaultEntry | null {
    return this.entries.get(path) ?? null
  }

  getChildren(dir: string): readonly IndexedVaultEntry[] {
    return this.children.get(dir) ?? []
  }

  getStat(path: string): FileStat | null {
    return this.entries.get(path)?.stat ?? null
  }

  getContentHash(path: string): string | null {
    return this.entries.get(path)?.contentHash ?? null
  }

  getContentHashes(): Set<string> {
    const hashes = new Set<string>()
    for (const entry of this.entries.values()) {
      if (entry.contentHash) hashes.add(entry.contentHash)
    }
    return hashes
  }

  /**
   * Revalidates one path without walking its parent or descendants. Used when
   * background scanning is disabled and a file becomes active.
   */
  async refreshPath(path: string): Promise<boolean> {
    const vault = this.vault
    if (!vault || path === '') return false
    if (!this.pathFilter(path)) {
      if (!this.entries.has(path)) return false
      const parent = dirname(path)
      this.markMutation()
      this.removeSubtree(path)
      this.children.set(
        parent,
        (this.children.get(parent) ?? []).filter(
          (entry) => entry.path !== path,
        ),
      )
      this.trigger('structure-change', [parent])
      this.scheduleSave()
      return true
    }
    const generation = this.generation
    const stat = await vault.stat(path)
    if (generation !== this.generation || vault !== this.vault) return false

    const previous = this.entries.get(path)
    const parent = dirname(path)
    if (!stat) {
      if (!previous) return false
      this.markMutation()
      this.removeSubtree(path)
      this.children.set(
        parent,
        (this.children.get(parent) ?? []).filter(
          (entry) => entry.path !== path,
        ),
      )
      this.ready = true
      this.trigger('structure-change', [parent])
      this.scheduleSave()
      return true
    }

    const scanned: ScannedVaultEntry = {
      name: basename(path),
      path,
      kind: stat.kind,
      stat,
    }
    const next = retainContentHash(scanned, previous)
    if (previous && sameEntry(previous, next)) return false
    this.markMutation()
    this.entries.set(path, next)
    if (next.kind === 'folder' && !this.children.has(path))
      this.children.set(path, [])
    const siblings = [...(this.children.get(parent) ?? [])]
    const index = siblings.findIndex((entry) => entry.path === path)
    if (index >= 0) siblings[index] = next
    else siblings.push(next)
    this.children.set(parent, sortEntries(siblings))
    this.ready = true
    if (!previous || !sameDirectoryEntry(previous, next))
      this.trigger('structure-change', [parent])
    else
      this.trigger('entry-change', [path])
    this.scheduleSave()
    return true
  }

  /**
   * Attaches a computed hash only if the file identity still matches the read
   * operation that produced it. Returns false when the file changed meanwhile.
   */
  setContentHash(path: string, contentHash: string, expected: FileStat): boolean {
    if (!isContentHash(contentHash)) return false
    const current = this.entries.get(path)
    if (
      !current ||
      current.kind !== 'file' ||
      current.stat.kind !== 'file' ||
      !sameFileIdentity(current.stat, expected)
    ) {
      return false
    }
    if (current.contentHash === contentHash) return true
    const updated = { ...current, contentHash }
    this.replaceEntry(updated)
    this.trigger('entry-change', [path])
    this.scheduleSave()
    return true
  }

  async refreshDirs(dirs: Iterable<string>): Promise<void> {
    const vault = this.vault
    if (!vault) return
    await this.bootstrapPromise
    const changes: DirectoryChange[] = []
    for (const dir of new Set(dirs)) {
      if (!this.pathFilter(dir)) continue
      changes.push(await this.refreshDirOnce(vault, dir))
    }
    if (changes.length > 0) {
      this.ready = true
      this.publishChanges(mergeDirectoryChanges(changes))
      this.scheduleSave()
    }
  }

  async flush(): Promise<void> {
    if (this.cacheSaveTimer !== null) {
      clearTimeout(this.cacheSaveTimer)
      this.cacheSaveTimer = null
    }
    await this.saveSnapshot()
  }

  private finishScan(scan: Promise<void>): void {
    if (this.scanPromise !== scan) return
    this.scanPromise = null
    if (this.rescanRequested && this.vault) {
      this.rescanRequested = false
      void this.rebuild().catch(() => {})
    }
  }

  private async restoreSnapshot(
    vault: Vault,
    generation: number,
  ): Promise<boolean> {
    const cache = this.indexCache
    if (!cache) return false
    const stored = await cache.load()
    if (generation !== this.generation || vault !== this.vault) return false
    const hasStoredSnapshot = stored.length > 0
    const restored = hasStoredSnapshot
      ? parseSnapshot({ entries: stored })
      : null
    if (hasStoredSnapshot && !restored) await cache.clear().catch(() => {})
    if (!restored) return false
    const visible: PersistedVaultIndexSnapshot = {
      ...restored,
      entries: restored.entries.filter((entry) =>
        this.pathFilter(entry.path)),
    }
    const { entries, children } = buildMaps(visible)
    this.entries = entries
    this.children = children
    this.ready = true
    this.trigger('structure-change', [...children.keys()])
    return true
  }

  private async scan(
    vault: Vault,
    generation: number,
    mutationGeneration: number,
  ): Promise<void> {
    const batches = vault.scanAll
      ? await vault.scanAll({
          concurrency: SCAN_CONCURRENCY,
          include: (entry) => this.pathFilter(entry.path),
          onDirectory: (batch) =>
            this.publishDirectory(batch, vault, generation),
        })
      : await scanVault(vault, {
          concurrency: SCAN_CONCURRENCY,
          include: (entry) => this.pathFilter(entry.path),
          onDirectory: (batch) =>
            this.publishDirectory(batch, vault, generation),
        })
    if (generation !== this.generation || vault !== this.vault) return
    if (mutationGeneration !== this.mutationGeneration) {
      this.rescanRequested = true
      return
    }

    const snapshot = snapshotFromBatches(batches, this.entries)
    const next = buildMaps(snapshot)
    const changed = changedDirectoryState(this.children, next.children)
    this.entries = next.entries
    this.children = next.children
    this.ready = true
    this.verified = true
    this.publishChanges(changed)
    this.trigger('resolved')
    this.scheduleSave()
  }

  private publishDirectory(
    batch: VaultDirectoryBatch,
    vault: Vault,
    generation: number,
  ): void {
    if (generation !== this.generation || vault !== this.vault) return
    const previousEntries = this.children.get(batch.dir) ?? []
    const entries = sortEntries(
      batch.entries
        .filter((entry) => this.pathFilter(entry.path))
        .map((entry) => retainContentHash(entry, this.entries.get(entry.path))),
    )
    const previous = new Set(
      (this.children.get(batch.dir) ?? []).map((entry) => entry.path),
    )
    for (const entry of entries) {
      previous.delete(entry.path)
      this.entries.set(entry.path, entry)
      if (entry.kind === 'folder' && !this.children.has(entry.path))
        this.children.set(entry.path, [])
    }
    for (const removed of previous) this.removeSubtree(removed)
    this.children.set(batch.dir, entries)
    this.ready = true
    this.publishChanges(classifyDirectoryChange(
      batch.dir,
      previousEntries,
      entries,
    ))
  }

  private async refreshDir(
    vault: Vault,
    dir: string,
  ): Promise<DirectoryChange> {
    const previousEntries = this.children.get(dir) ?? []
    let listed: VaultEntry[]
    try {
      listed = (await vault.list(dir)).filter((entry) =>
        this.pathFilter(entry.path),
      )
    } catch {
      this.removeSubtree(dir)
      return previousEntries.length > 0
        ? { structureDirs: [dir], entryPaths: [] }
        : EMPTY_DIRECTORY_CHANGE
    }
    const previous = new Set(
      (this.children.get(dir) ?? []).map((entry) => entry.path),
    )
    const next = await mapWithConcurrency(
      listed,
      SCAN_CONCURRENCY,
      async (entry) => {
      if (entry.kind === 'folder') {
        return {
          ...entry,
          stat: { kind: 'folder' as const, mtime: 0, size: 0 },
        }
      }
      const stat = await vault.stat(entry.path)
      return stat ? { ...entry, stat } : null
      },
    )
    const indexed = sortEntries(next
      .filter((entry): entry is IndexedVaultEntry => entry !== null)
      .map((entry) => retainContentHash(entry, this.entries.get(entry.path))))
    for (const entry of indexed) {
      previous.delete(entry.path)
      this.entries.set(entry.path, entry)
      if (entry.kind === 'folder' && !this.children.has(entry.path))
        this.children.set(entry.path, [])
    }
    for (const removed of previous) this.removeSubtree(removed)
    this.children.set(dir, indexed)
    return classifyDirectoryChange(dir, previousEntries, indexed)
  }

  private refreshDirOnce(
    vault: Vault,
    dir: string,
  ): Promise<DirectoryChange> {
    const current = this.dirRefreshes.get(dir)
    if (current) return current
    const refresh = this.refreshDir(vault, dir)
    this.dirRefreshes.set(dir, refresh)
    void refresh.then(
      () => {
        if (this.dirRefreshes.get(dir) === refresh)
          this.dirRefreshes.delete(dir)
      },
      () => {
        if (this.dirRefreshes.get(dir) === refresh)
          this.dirRefreshes.delete(dir)
      },
    )
    return refresh
  }

  private async refreshStat(path: string): Promise<void> {
    const vault = this.vault
    const current = this.entries.get(path)
    if (!vault || !current) return
    const stat = await vault.stat(path)
    if (!stat) return
    const updated = {
      ...current,
      stat,
      // A backend modify event is stronger evidence than a coarse timestamp.
      // Clear the hash even when a same-size write happened within one mtime tick.
      contentHash: undefined,
    }
    if (sameEntry(current, updated)) return
    this.replaceEntry(updated)
    this.trigger('entry-change', [path])
    this.scheduleSave()
  }

  private handlePathChange(path: string): void {
    if (!this.pathFilter(path)) return
    this.markMutation()
    void this.refreshDirs([dirname(path)]).catch(() => {
      this.rescanRequested = true
    })
  }

  private handleRename(oldPath: string, newPath: string): void {
    const oldIndexed = this.pathFilter(oldPath)
    const newIndexed = this.pathFilter(newPath)
    if (!oldIndexed && !newIndexed) return
    this.markMutation()
    if (oldIndexed && newIndexed)
      this.renameSubtree(oldPath, newPath)
    else if (oldIndexed) this.removeSubtree(oldPath)
    const refresh = this.refreshDirs([
      dirname(oldPath),
      dirname(newPath),
    ])
    void refresh
      .then(() => {
        if (oldIndexed !== newIndexed) return this.rebuild()
      })
      .catch(() => {
        this.rescanRequested = true
      })
  }

  private handleModify(path: string): void {
    if (!this.pathFilter(path)) return
    this.markMutation()
    void this.refreshStat(path).catch(() => {
      this.rescanRequested = true
    })
  }

  private markMutation(): void {
    this.mutationGeneration++
    if (this.scanPromise) this.rescanRequested = true
  }

  private renameSubtree(oldPath: string, newPath: string): void {
    const prefix = `${oldPath}/`
    const replacements: IndexedVaultEntry[] = []
    for (const [path, entry] of [...this.entries]) {
      if (path !== oldPath && !path.startsWith(prefix)) continue
      this.entries.delete(path)
      const nextPath = newPath + path.slice(oldPath.length)
      replacements.push({
        ...entry,
        path: nextPath,
        name: basename(nextPath),
      })
    }
    for (const entry of replacements) this.entries.set(entry.path, entry)

    for (const [dir, entries] of [...this.children]) {
      const nextDir =
        dir === oldPath || dir.startsWith(prefix)
          ? newPath + dir.slice(oldPath.length)
          : dir
      const nextEntries = entries.map((entry) => {
        if (entry.path !== oldPath && !entry.path.startsWith(prefix))
          return entry
        const path = newPath + entry.path.slice(oldPath.length)
        return { ...entry, path, name: basename(path) }
      })
      if (nextDir !== dir) this.children.delete(dir)
      this.children.set(nextDir, sortEntries(nextEntries))
    }
    this.trigger('structure-change', [dirname(oldPath), dirname(newPath)])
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

  private replaceEntry(entry: IndexedVaultEntry): void {
    this.entries.set(entry.path, entry)
    const siblings = this.children.get(dirname(entry.path))
    if (!siblings) return
    const index = siblings.findIndex((candidate) => candidate.path === entry.path)
    if (index >= 0) siblings[index] = entry
  }

  private publishChanges(change: DirectoryChange): void {
    if (change.structureDirs.length > 0)
      this.trigger('structure-change', change.structureDirs)
    if (change.entryPaths.length > 0)
      this.trigger('entry-change', change.entryPaths)
  }

  private scheduleSave(): void {
    if (!this.indexCache || this.cacheSaveTimer !== null) return
    this.cacheSaveTimer = setTimeout(() => {
      this.cacheSaveTimer = null
      void this.saveSnapshot()
    }, CACHE_SAVE_DELAY)
    const timer = this.cacheSaveTimer as unknown as { unref?: () => void }
    timer.unref?.()
  }

  private async saveSnapshot(): Promise<void> {
    const cache = this.indexCache
    if (!cache || !this.ready) return
    if (this.cacheSavePromise) return this.cacheSavePromise
    const snapshot = createSnapshot(this.entries)
    const save = cache.save(snapshot.entries)
    this.cacheSavePromise = save
    try {
      await save
    } finally {
      if (this.cacheSavePromise === save) this.cacheSavePromise = null
    }
  }
}
