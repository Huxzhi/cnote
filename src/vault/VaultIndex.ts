import { Events } from '../events.ts'
import {
  basename,
  dirname,
  type FileStat,
  type ScannedVaultEntry,
  type Vault,
  type VaultDirectoryBatch,
  type VaultEntry,
} from './vault.ts'
import {
  getVaultRecordStore,
  type VaultRecordSnapshot,
  type VaultRecordStore,
} from './VaultRecordStore.ts'
import { PortableIndexStore } from '../sync/portableIndex.ts'

const SCAN_CONCURRENCY = 8
const CACHE_SAVE_DELAY = 15_000

export interface IndexedVaultEntry extends VaultEntry {
  stat: FileStat
  /** SHA-256 of file content when it has been computed by a content consumer. */
  contentHash?: string
}

interface PersistedVaultIndexEntry {
  name: string
  path: string
  kind: 'file' | 'folder'
  mtime: number
  size: number
  sourceRevision?: string
  contentHash?: string
}

interface PersistedVaultIndexSnapshot {
  entries: PersistedVaultIndexEntry[]
  portableHeadHash?: string
}

type VaultIndexEvents = {
  /** Directories whose direct children changed. */
  change: (dirs: readonly string[]) => void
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
  private recordStore: VaultRecordStore | null = null
  private cacheSaveTimer: ReturnType<typeof setTimeout> | null = null
  private cacheSavePromise: Promise<void> | null = null
  private dirRefreshes = new Map<string, Promise<void>>()
  private generation = 0
  private mutationGeneration = 0
  private portableHeadHash: string | null = null
  private rescanRequested = false
  private backgroundScanning = true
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
    this.recordStore = vault ? getVaultRecordStore(vault.cacheKey) : null
    this.ready = false
    this.verified = false
    this.rescanRequested = false
    this.mutationGeneration = 0
    this.portableHeadHash = null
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
    if (!vault || !isIndexedVaultPath(path) || path === '') return false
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
      this.trigger('change', [parent])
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
    this.trigger('change', [parent])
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
      current.stat.mtime !== expected.mtime ||
      current.stat.size !== expected.size ||
      current.stat.sourceRevision !== expected.sourceRevision
    ) {
      return false
    }
    if (current.contentHash === contentHash) return true
    const updated = { ...current, contentHash }
    this.replaceEntry(updated)
    this.scheduleSave()
    return true
  }

  async refreshDirs(dirs: Iterable<string>): Promise<void> {
    const vault = this.vault
    if (!vault) return
    await this.bootstrapPromise
    const changed: string[] = []
    for (const dir of new Set(dirs)) {
      if (!isIndexedVaultPath(dir)) continue
      await this.refreshDirOnce(vault, dir)
      changed.push(dir)
    }
    if (changed.length > 0) {
      this.ready = true
      this.trigger('change', changed)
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
    const store = this.recordStore
    if (!store) return false
    let stored = await store.load()
    const portable = await new PortableIndexStore(vault).load()
    if (generation !== this.generation || vault !== this.vault) return false
    if (portable && stored.state.portableHeadHash !== portable.headHash) {
      await store.mergePortable(portable.records, portable.headHash)
      stored = await store.load()
      if (generation !== this.generation || vault !== this.vault) return false
    }
    this.portableHeadHash = portable?.headHash ?? null
    const hasStoredSnapshot = stored.records.length > 0 ||
      Boolean(stored.state.portableHeadHash)
    const restored = hasStoredSnapshot
      ? parseSnapshot(snapshotFromRecords(stored))
      : null
    if (hasStoredSnapshot && !restored) await store.clear().catch(() => {})
    if (!restored) return false
    const { entries, children } = buildMaps(restored)
    this.entries = entries
    this.children = children
    this.ready = true
    this.trigger('change', [...children.keys()])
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
          include: isVisibleEntry,
          onDirectory: (batch) =>
            this.publishDirectory(batch, vault, generation),
        })
      : await scanWithListAndStat(vault, {
          concurrency: SCAN_CONCURRENCY,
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
    const changed = changedDirectories(this.children, next.children)
    this.entries = next.entries
    this.children = next.children
    this.ready = true
    this.verified = true
    if (changed.length > 0) this.trigger('change', changed)
    this.trigger('resolved')
    this.scheduleSave()
  }

  private publishDirectory(
    batch: VaultDirectoryBatch,
    vault: Vault,
    generation: number,
  ): void {
    if (generation !== this.generation || vault !== this.vault) return
    const entries = sortEntries(
      batch.entries
        .filter(isVisibleEntry)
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
    this.trigger('change', [batch.dir])
  }

  private async refreshDir(vault: Vault, dir: string): Promise<void> {
    let listed: VaultEntry[]
    try {
      listed = (await vault.list(dir)).filter(isVisibleEntry)
    } catch {
      this.removeSubtree(dir)
      return
    }
    const previous = new Set(
      (this.children.get(dir) ?? []).map((entry) => entry.path),
    )
    const next = await mapLimit(listed, SCAN_CONCURRENCY, async (entry) => {
      if (entry.kind === 'folder') {
        return {
          ...entry,
          stat: { kind: 'folder' as const, mtime: 0, size: 0 },
        }
      }
      const stat = await vault.stat(entry.path)
      return stat ? { ...entry, stat } : null
    })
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
  }

  private refreshDirOnce(vault: Vault, dir: string): Promise<void> {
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
    this.replaceEntry(updated)
    this.trigger('change', [dirname(path)])
    this.scheduleSave()
  }

  private handlePathChange(path: string): void {
    if (!isIndexedVaultPath(path)) return
    this.markMutation()
    void this.refreshDirs([dirname(path)]).catch(() => {
      this.rescanRequested = true
    })
  }

  private handleRename(oldPath: string, newPath: string): void {
    if (!isIndexedVaultPath(oldPath) && !isIndexedVaultPath(newPath)) return
    this.markMutation()
    if (isIndexedVaultPath(oldPath) && isIndexedVaultPath(newPath))
      this.renameSubtree(oldPath, newPath)
    void this.refreshDirs([
      dirname(oldPath),
      dirname(newPath),
    ]).catch(() => {
      this.rescanRequested = true
    })
  }

  private handleModify(path: string): void {
    if (!isIndexedVaultPath(path)) return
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
    this.trigger('change', [dirname(oldPath), dirname(newPath)])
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

  private scheduleSave(): void {
    if (!this.recordStore || this.cacheSaveTimer !== null) return
    this.cacheSaveTimer = setTimeout(() => {
      this.cacheSaveTimer = null
      void this.saveSnapshot()
    }, CACHE_SAVE_DELAY)
    const timer = this.cacheSaveTimer as unknown as { unref?: () => void }
    timer.unref?.()
  }

  private async saveSnapshot(): Promise<void> {
    const store = this.recordStore
    if (!store || !this.ready) return
    if (this.cacheSavePromise) return this.cacheSavePromise
    const snapshot = createSnapshot(this.entries, this.portableHeadHash)
    const save = store.saveIndex(snapshot.entries)
    this.cacheSavePromise = save
    try {
      await save
    } finally {
      if (this.cacheSavePromise === save) this.cacheSavePromise = null
    }
  }
}

async function scanWithListAndStat(
  vault: Vault,
  options: {
    concurrency: number
    onDirectory: (batch: VaultDirectoryBatch) => void
  },
): Promise<VaultDirectoryBatch[]> {
  const batches: VaultDirectoryBatch[] = []
  let directories = ['']
  while (directories.length > 0) {
    const listed = await mapLimit(
      directories,
      options.concurrency,
      async (dir) => ({
        dir,
        entries: (await vault.list(dir)).filter(isVisibleEntry),
      }),
    )
    const nextDirectories: string[] = []
    for (const result of listed) {
      const scanned = await mapLimit(
        result.entries,
        options.concurrency,
        async (entry): Promise<ScannedVaultEntry | null> => {
          if (entry.kind === 'folder') {
            nextDirectories.push(entry.path)
            return {
              ...entry,
              stat: { kind: 'folder', mtime: 0, size: 0 },
            }
          }
          const stat = await vault.stat(entry.path)
          return stat ? { ...entry, stat } : null
        },
      )
      const batch = {
        dir: result.dir,
        entries: sortEntries(
          scanned.filter(
            (entry): entry is ScannedVaultEntry => entry !== null,
          ),
        ),
      }
      batches.push(batch)
      options.onDirectory(batch)
    }
    directories = nextDirectories
  }
  return batches
}

async function mapLimit<T, R>(
  values: readonly T[],
  limit: number,
  mapper: (value: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(values.length)
  let cursor = 0
  const workers = Array.from(
    { length: Math.min(Math.max(1, limit), values.length) },
    async () => {
      while (cursor < values.length) {
        const index = cursor++
        results[index] = await mapper(values[index], index)
      }
    },
  )
  await Promise.all(workers)
  return results
}

function createSnapshot(
  entries: ReadonlyMap<string, IndexedVaultEntry>,
  portableHeadHash?: string | null,
): PersistedVaultIndexSnapshot {
  return {
    entries: [...entries.values()]
      .sort((left, right) => left.path.localeCompare(right.path))
      .map((entry) => ({
        name: entry.name,
        path: entry.path,
        kind: entry.kind,
        mtime: entry.stat.mtime,
        size: entry.stat.size,
        ...(entry.stat.sourceRevision
          ? { sourceRevision: entry.stat.sourceRevision }
          : {}),
        ...(entry.contentHash ? { contentHash: entry.contentHash } : {}),
      })),
    ...(portableHeadHash ? { portableHeadHash } : {}),
  }
}

function snapshotFromRecords(
  snapshot: VaultRecordSnapshot,
): PersistedVaultIndexSnapshot {
  return {
    entries: snapshot.records.map(({
      recordHash: _recordHash,
      localRevision: _localRevision,
      ...entry
    }) => entry),
    ...(snapshot.state.portableHeadHash
      ? { portableHeadHash: snapshot.state.portableHeadHash }
      : {}),
  }
}

function snapshotFromBatches(
  batches: readonly VaultDirectoryBatch[],
  current: ReadonlyMap<string, IndexedVaultEntry>,
): PersistedVaultIndexSnapshot {
  const entries = new Map<string, IndexedVaultEntry>()
  for (const batch of batches) {
    for (const entry of batch.entries) {
      entries.set(
        entry.path,
        retainContentHash(entry, current.get(entry.path)),
      )
    }
  }
  return createSnapshot(entries)
}

function parseSnapshot(value: unknown): PersistedVaultIndexSnapshot | null {
  if (!isRecord(value) || !Array.isArray(value.entries)) return null
  if (
    value.portableHeadHash !== undefined &&
    !isContentHash(value.portableHeadHash)
  ) {
    return null
  }
  const seen = new Set<string>()
  const entries: PersistedVaultIndexSnapshot['entries'] = []
  for (const candidate of value.entries) {
    if (!isRecord(candidate)) return null
    const {
      name,
      path,
      kind,
      mtime,
      size,
      sourceRevision,
      contentHash,
    } = candidate
    if (
      typeof name !== 'string' ||
      typeof path !== 'string' ||
      (kind !== 'file' && kind !== 'folder') ||
      typeof mtime !== 'number' ||
      !Number.isFinite(mtime) ||
      mtime < 0 ||
      typeof size !== 'number' ||
      !Number.isFinite(size) ||
      size < 0 ||
      (sourceRevision !== undefined &&
        typeof sourceRevision !== 'string') ||
      path === '' ||
      basename(path) !== name ||
      !isIndexedVaultPath(path) ||
      seen.has(path) ||
      (contentHash !== undefined &&
        (kind !== 'file' || !isContentHash(contentHash)))
    ) {
      return null
    }
    seen.add(path)
    entries.push({
      name,
      path,
      kind,
      mtime,
      size,
      ...(typeof sourceRevision === 'string' ? { sourceRevision } : {}),
      ...(typeof contentHash === 'string' ? { contentHash } : {}),
    })
  }
  const folders = new Set(
    entries.filter((entry) => entry.kind === 'folder').map((entry) => entry.path),
  )
  if (entries.some((entry) => dirname(entry.path) !== '' &&
    !folders.has(dirname(entry.path)))) return null
  return {
    entries,
    ...(typeof value.portableHeadHash === 'string'
      ? { portableHeadHash: value.portableHeadHash }
      : {}),
  }
}

function buildMaps(snapshot: PersistedVaultIndexSnapshot): {
  entries: Map<string, IndexedVaultEntry>
  children: Map<string, IndexedVaultEntry[]>
} {
  const entries = new Map<string, IndexedVaultEntry>()
  const children = new Map<string, IndexedVaultEntry[]>([['', []]])
  for (const persisted of snapshot.entries) {
    const entry: IndexedVaultEntry = {
      name: persisted.name,
      path: persisted.path,
      kind: persisted.kind,
      stat: {
        kind: persisted.kind,
        mtime: persisted.mtime,
        size: persisted.size,
        ...(persisted.sourceRevision
          ? { sourceRevision: persisted.sourceRevision }
          : {}),
      },
      ...(persisted.contentHash
        ? { contentHash: persisted.contentHash }
        : {}),
    }
    entries.set(entry.path, entry)
    const siblings = children.get(dirname(entry.path)) ?? []
    siblings.push(entry)
    children.set(dirname(entry.path), siblings)
    if (entry.kind === 'folder' && !children.has(entry.path))
      children.set(entry.path, [])
  }
  for (const [dir, values] of children)
    children.set(dir, sortEntries(values))
  return { entries, children }
}

function changedDirectories(
  current: ReadonlyMap<string, readonly IndexedVaultEntry[]>,
  next: ReadonlyMap<string, readonly IndexedVaultEntry[]>,
): string[] {
  const changed: string[] = []
  for (const dir of new Set([...current.keys(), ...next.keys()])) {
    const left = current.get(dir) ?? []
    const right = next.get(dir) ?? []
    if (
      left.length !== right.length ||
      left.some((entry, index) => !sameEntry(entry, right[index]))
    ) {
      changed.push(dir)
    }
  }
  return changed
}

function sameEntry(
  left: IndexedVaultEntry,
  right: IndexedVaultEntry | undefined,
): boolean {
  return !!right &&
    left.path === right.path &&
    left.kind === right.kind &&
    left.stat.mtime === right.stat.mtime &&
    left.stat.size === right.stat.size &&
    left.stat.sourceRevision === right.stat.sourceRevision &&
    left.contentHash === right.contentHash
}

function retainContentHash(
  scanned: ScannedVaultEntry,
  previous: IndexedVaultEntry | undefined,
): IndexedVaultEntry {
  if (
    previous?.kind === 'file' &&
    scanned.kind === 'file' &&
    previous.stat.kind === 'file' &&
    scanned.stat.kind === 'file' &&
    sameFileIdentity(previous.stat, scanned.stat) &&
    previous.contentHash
  ) {
    return { ...scanned, contentHash: previous.contentHash }
  }
  return scanned
}

function sameFileIdentity(left: FileStat, right: FileStat): boolean {
  if (
    left.sourceRevision !== undefined ||
    right.sourceRevision !== undefined
  ) {
    return left.sourceRevision === right.sourceRevision &&
      left.size === right.size
  }
  return left.mtime === right.mtime && left.size === right.size
}

function sortEntries<T extends VaultEntry>(entries: readonly T[]): T[] {
  return [...entries].sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === 'folder' ? -1 : 1
    return left.name.localeCompare(right.name)
  })
}

function isVisibleEntry(entry: VaultEntry): boolean {
  return !entry.name.startsWith('.') && isIndexedVaultPath(entry.path)
}

function isIndexedVaultPath(path: string): boolean {
  return path === '' || path.split('/').every((segment) => !segment.startsWith('.'))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isContentHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}
