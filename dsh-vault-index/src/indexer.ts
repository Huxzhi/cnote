/**
 * Indexer: the serial commit pipeline that diffs scan results, parses changed
 * files, updates the link index, persists records and reports batches.
 *
 * All memory changes, persistence and event emission for a batch happen inside
 * one queue slot. Parsing may run with bounded concurrency before that slot
 * takes ownership of the state.
 * @module dsh-vault-index/indexer
 */

import { createHash } from 'node:crypto'
import path from 'node:path'
import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs'
import type {
  VaultChangeBatch,
  VaultFileKind,
  VaultMetadata,
  VaultResolvedBatch,
} from './api.ts'
import type { VaultConfigSnapshot } from './config.ts'
import {
  VaultIndexError,
  toErrorInfo,
  toFileError,
  type VaultFileError,
  type VaultIndexErrorInfo,
} from './errors.ts'
import { LinkIndex } from './links.ts'
import { parseAttachment, kindForPath } from './parser/files.ts'
import {
  ParsedNoteCache,
  parseMarkdown,
  filenameStem,
} from './parser/markdown.ts'
import type { ParsedNote, VaultFileRecord } from './parser/types.ts'
import {
  extensionOf,
  fileNameOf,
  isUnder,
  normalizeVaultPath,
} from './paths.ts'
import {
  compileExclude,
  isExcludedPath,
  scanSubtree,
  scanVault,
  type Matcher,
  type ScanDirectory,
  type ScanFileEntry,
  type ScanResult,
} from './scanner.ts'
import { PARSER_VERSION } from './constants.ts'
import type { VaultStore } from './store.ts'

export type BatchCause = 'watch' | 'manual' | 'config' | 'retry'

export interface IndexerCounts {
  fileCount: number
  noteCount: number
  attachmentCount: number
  linkCount: number
  unresolvedLinkCount: number
  pendingFiles: number
}

export type IndexerPhase = 'scanning' | 'resolving' | 'updating' | 'ready'

export interface IndexerHooks {
  onPhase(phase: IndexerPhase): void
  onStatus(): void
  onChanged(batch: VaultChangeBatch): void
  onResolved(batch: VaultResolvedBatch): void
  onError(error: VaultIndexErrorInfo): void
  onPersistence(state: 'ok' | 'degraded'): void
  /** Current indexable directory tree, for watcher reconciliation. */
  onDirectories(directories: readonly ScanDirectory[]): void
}

export interface IndexerLogger {
  warn(message: string): void
}

export interface IndexerOptions {
  fs: FileSystem
  rootPath: string
  rootTarget: FsTarget
  store: VaultStore
  config: VaultConfigSnapshot
  generation: number
  signal: AbortSignal
  hooks: IndexerHooks
  logger: IndexerLogger
}

interface ReconcileScope {
  full: boolean
  dirs: readonly string[]
  files: readonly string[]
}

const PARSE_CONCURRENCY = 4
const HASH_CACHE_LIMIT = 256

export class VaultIndexer {
  private readonly fs: FileSystem
  private readonly rootPath: string
  private readonly rootTarget: FsTarget
  private readonly store: VaultStore
  private config: VaultConfigSnapshot
  private readonly generation: number
  private readonly signal: AbortSignal
  private readonly hooks: IndexerHooks
  private readonly logger: IndexerLogger
  private readonly files = new Map<string, VaultFileRecord>()
  private readonly cache = new ParsedNoteCache(HASH_CACHE_LIMIT)
  private readonly dirtyWrites = new Set<string>()
  private readonly dirtyDeletes = new Set<string>()
  private readonly directoryTargets = new Map<string, FsTarget>()
  private blockedMatchers: Matcher[]
  private linkIndex: LinkIndex
  private revision: number
  private queue: Promise<void> = Promise.resolve()
  private disposed = false
  private pendingFiles = 0

  constructor(options: IndexerOptions) {
    this.fs = options.fs
    this.rootPath = options.rootPath
    this.rootTarget = options.rootTarget
    this.store = options.store
    this.config = options.config
    this.generation = options.generation
    this.signal = options.signal
    this.hooks = options.hooks
    this.logger = options.logger
    this.blockedMatchers = compileExclude(options.config.blockedPaths)
    this.revision = options.store.revision
    for (const record of options.store.records) {
      this.files.set(record.path, record)
    }
    this.linkIndex = new LinkIndex(this.files.values())
  }

  get currentRevision(): number {
    return this.revision
  }

  get counts(): IndexerCounts {
    let notes = 0
    let attachments = 0
    for (const record of this.files.values()) {
      if (record.kind === 'note') notes++
      else if (record.kind === 'attachment') attachments++
    }
    return {
      fileCount: this.files.size,
      noteCount: notes,
      attachmentCount: attachments,
      linkCount: this.linkIndex.linkCount,
      unresolvedLinkCount: this.linkIndex.unresolvedLinkCount,
      pendingFiles: this.pendingFiles,
    }
  }

  get links(): LinkIndex {
    return this.linkIndex
  }

  get directories(): ScanDirectory[] {
    return [...this.directoryTargets.entries()]
      .map(([path, target]) => ({ path, target }))
      .sort((a, b) => a.path.localeCompare(b.path))
  }

  getRecord(path: string): VaultFileRecord | undefined {
    return this.linkIndex.getRecord(path)
  }

  /** Apply non-identity options (limits, excludes) for subsequent work. */
  updateConfig(config: VaultConfigSnapshot): void {
    this.config = config
    this.blockedMatchers = compileExclude(config.blockedPaths)
  }

  records(): IterableIterator<VaultFileRecord> {
    return this.files.values()
  }

  /** First complete index; no `changed`/`resolved` events are emitted. */
  initialScan(result: ScanResult): Promise<void> {
    return this.enqueue(
      () =>
        this.reconcile(
          result,
          { full: true, dirs: [], files: [] },
          'config',
          true,
        ),
      true,
    )
  }

  /** Re-scan the whole Vault tree. */
  refreshAll(cause: BatchCause): Promise<void> {
    return this.enqueue(async () => {
      this.assertUsable()
      this.hooks.onPhase('updating')
      const result = await scanVault(
        this.fs,
        this.rootTarget,
        this.scanOptions(),
        this.signal,
      )
      await this.reconcile(
        result,
        { full: true, dirs: [], files: [] },
        cause,
        false,
      )
      this.hooks.onPhase('ready')
    })
  }

  /** Re-check explicit Vault paths, or a single directory subtree. */
  refreshPaths(paths: readonly string[], cause: BatchCause): Promise<void> {
    return this.enqueue(async () => {
      this.assertUsable()
      this.hooks.onPhase('updating')
      const entries: ScanFileEntry[] = []
      const dirs: string[] = []
      const files: string[] = []
      const errors: VaultFileError[] = []

      for (const raw of paths) {
        const vaultPath = normalizeVaultPath(raw)
        if (vaultPath === null || vaultPath === '') {
          throw new VaultIndexError(
            'VAULT_PATH_INVALID',
            `无效的 Vault 相对路径：${raw}`,
            raw,
          )
        }
        if (isExcludedPath(vaultPath, this.blockedMatchers)) {
          throw new VaultIndexError(
            'VAULT_PATH_BLOCKED',
            `路径已被屏蔽：${vaultPath}`,
            vaultPath,
          )
        }
        const absolute = path.join(this.rootPath, ...vaultPath.split('/'))
        const target = await this.fs.resolve(absolute, { signal: this.signal })
        if (!this.fs.contains(this.rootTarget, target)) {
          throw new VaultIndexError(
            'VAULT_PATH_INVALID',
            `路径不在 Vault 内：${vaultPath}`,
            vaultPath,
          )
        }
        const info = await this.fs.stat(target, this.signal)
        if (!info || info.type === 'other') {
          files.push(vaultPath)
          continue
        }
        if (info.type === 'file') {
          entries.push({
            path: vaultPath,
            target,
            size: info.size ?? 0,
            version: info.version,
          })
          files.push(vaultPath)
        } else {
          dirs.push(vaultPath)
          const subtree = await scanSubtree(
            this.fs,
            target,
            vaultPath,
            this.scanOptions(),
            this.signal,
          )
          entries.push(...subtree.files)
          errors.push(...subtree.errors)
        }
      }

      await this.reconcile(
        { files: entries, directories: [], errors },
        { full: false, dirs, files },
        cause,
        false,
      )
      this.hooks.onPhase('ready')
    })
  }

  /** Re-check one directory subtree (watcher granularity). */
  refreshDirectory(directory: string, cause: BatchCause): Promise<void> {
    return this.enqueue(async () => {
      this.assertUsable()
      if (isExcludedPath(directory, this.blockedMatchers)) return
      this.hooks.onPhase('updating')
      const absolute = path.join(this.rootPath, ...directory.split('/'))
      const target = await this.fs.resolve(absolute, { signal: this.signal })
      let result: ScanResult = { files: [], directories: [], errors: [] }
      if (
        this.fs.contains(this.rootTarget, target) &&
        (await this.fs.stat(target, this.signal))
      ) {
        result = await scanSubtree(
          this.fs,
          target,
          directory,
          this.scanOptions(),
          this.signal,
        )
      }
      await this.reconcile(
        result,
        { full: false, dirs: [directory], files: [] },
        cause,
        false,
      )
      this.hooks.onPhase('ready')
    })
  }

  whenSettled(): Promise<void> {
    if (this.disposed) {
      return Promise.reject(
        new VaultIndexError('VAULT_DISPOSED', 'Vault 索引已卸载'),
      )
    }
    return this.queue.then(() => undefined)
  }

  async dispose(): Promise<void> {
    this.disposed = true
    this.cache.clear()
    await this.queue.catch(() => undefined)
  }

  // ── Pipeline ──────────────────────────────────────────────────────────────

  private async reconcile(
    result: ScanResult,
    scope: ReconcileScope,
    cause: BatchCause,
    initial: boolean,
  ): Promise<void> {
    this.assertUsable()
    const entries = new Map<string, ScanFileEntry>()
    for (const entry of result.files) {
      if (normalizeVaultPath(entry.path) === null) continue
      entries.set(entry.path, entry)
    }

    this.updateDirectories(result, scope)
    this.hooks.onDirectories(this.directories)

    const removals: string[] = []
    for (const record of this.files.values()) {
      if (entries.has(record.path)) continue
      if (this.inRemovalScope(record.path, scope)) removals.push(record.path)
    }

    const toParse: ScanFileEntry[] = []
    for (const entry of entries.values()) {
      const previous = this.files.get(entry.path)
      if (!previous) {
        toParse.push(entry)
        continue
      }
      const resolved = await this.ensureEntry(entry)
      if (!isUnchanged(previous, resolved)) toParse.push(resolved)
    }

    const previous = new Map<string, VaultFileRecord>()
    for (const entry of toParse) {
      const record = this.files.get(entry.path)
      if (record) previous.set(entry.path, record)
    }

    this.pendingFiles = toParse.length
    this.hooks.onStatus()
    if (!initial) this.hooks.onPhase('updating')

    const parsed = await mapLimit(
      toParse,
      PARSE_CONCURRENCY,
      (entry) => this.parseEntry(entry),
      this.signal,
    )
    this.pendingFiles = 0
    this.hooks.onStatus()
    this.hooks.onPhase('resolving')

    if (
      parsed.length === 0 &&
      removals.length === 0 &&
      this.dirtyWrites.size === 0 &&
      this.dirtyDeletes.size === 0
    ) {
      this.failScanErrors(result.errors)
      return
    }

    await this.commit(parsed, removals, previous, cause, initial, result.errors)
  }

  private async ensureEntry(entry: ScanFileEntry): Promise<ScanFileEntry> {
    if (entry.version) return entry
    try {
      const info = await this.fs.stat(entry.target, this.signal)
      if (!info) return entry
      return {
        ...entry,
        size: info.size ?? entry.size,
        version: info.version,
      }
    } catch {
      return entry
    }
  }

  private async parseEntry(entry: ScanFileEntry): Promise<VaultFileRecord> {
    this.assertUsable()
    const kind = kindForPath(entry.path)
    const version = entry.version ? String(entry.version) : ''
    const indexedAt = Date.now()
    if (kind === 'note') {
      if (entry.size > this.config.maxNoteBytes) {
        return {
          path: entry.path,
          kind,
          size: entry.size,
          sourceVersion: version,
          contentHash: null,
          parserVersion: PARSER_VERSION,
          indexedAt,
          metadata: this.skeletonMetadata(entry.path, kind),
          links: [],
          parseError: {
            path: entry.path,
            code: 'VAULT_LIMIT_EXCEEDED',
            message: `文件超过 ${this.config.maxNoteBytes} 字节，未读取正文`,
          },
        }
      }
      try {
        const content = await this.fs.readText(entry.target, this.signal)
        const contentHash = createHash('sha256')
          .update(content, 'utf8')
          .digest('hex')
        let note = this.cache.get(contentHash, entry.path)
        if (!note) {
          note = parseMarkdown(content, entry.path)
          this.cache.set(contentHash, entry.path, note)
        }
        return {
          path: entry.path,
          kind,
          size: entry.size,
          sourceVersion: version,
          contentHash,
          parserVersion: PARSER_VERSION,
          indexedAt,
          metadata: metadataFromNote(note),
          links: note.links,
          parseError: note.parseError,
        }
      } catch (error) {
        if (this.signal.aborted) throw abortError()
        const fileError = toFileError(error, entry.path)
        return {
          path: entry.path,
          kind,
          size: entry.size,
          sourceVersion: version,
          contentHash: null,
          parserVersion: PARSER_VERSION,
          indexedAt,
          metadata: this.skeletonMetadata(entry.path, kind),
          links: [],
          parseError: fileError,
        }
      }
    }

    const attachment = await parseAttachment(
      this.fs,
      entry.path,
      entry.target,
      { parseImageDimensions: this.config.parseImageDimensions },
      this.signal,
    )
    return {
      path: entry.path,
      kind,
      size: entry.size,
      sourceVersion: version,
      contentHash: null,
      parserVersion: PARSER_VERSION,
      indexedAt,
      metadata: {
        title: attachment.title,
        aliases: [],
        tags: [],
        frontmatter: {},
        headings: [],
        attachment: {
          mime: attachment.mime,
          ...(attachment.width ? { width: attachment.width } : {}),
          ...(attachment.height ? { height: attachment.height } : {}),
        },
      },
      links: [],
      parseError: null,
    }
  }

  private async commit(
    upserts: VaultFileRecord[],
    removals: string[],
    previous: ReadonlyMap<string, VaultFileRecord>,
    cause: BatchCause,
    initial: boolean,
    scanErrors: readonly VaultFileError[],
  ): Promise<void> {
    this.assertUsable()
    const changes = this.linkIndex.applyChanges(upserts, removals)
    for (const path of removals) this.files.delete(path)
    for (const record of upserts) this.files.set(record.path, record)

    const metadataChanged = upserts
      .filter((record) => {
        const before = previous.get(record.path)
        return !before || metadataSignature(before) !== metadataSignature(record)
      })
      .map((record) => record.path)
      .sort()

    let degraded = false
    for (const path of removals) {
      try {
        await this.store.delete(path)
      } catch (error) {
        degraded = true
        this.dirtyDeletes.add(path)
        this.reportPersistence(error)
      }
    }
    for (const path of [...this.dirtyDeletes]) {
      if (this.files.has(path)) {
        this.dirtyDeletes.delete(path)
        continue
      }
      try {
        await this.store.delete(path)
        this.dirtyDeletes.delete(path)
      } catch (error) {
        degraded = true
        this.reportPersistence(error)
      }
    }
    for (const record of upserts) {
      try {
        await this.store.put(record)
        this.dirtyWrites.delete(record.path)
      } catch (error) {
        degraded = true
        this.dirtyWrites.add(record.path)
        this.reportPersistence(error)
      }
    }
    for (const path of [...this.dirtyWrites]) {
      const record = this.files.get(path)
      if (!record) {
        this.dirtyWrites.delete(path)
        continue
      }
      try {
        await this.store.put(record)
        this.dirtyWrites.delete(path)
      } catch (error) {
        degraded = true
        this.reportPersistence(error)
      }
    }

    let revision = this.revision
    const nextRevision = revision + 1
    try {
      await this.store.saveMeta({
        revision: nextRevision,
        lastScanAt: Date.now(),
      })
      revision = nextRevision
    } catch (error) {
      degraded = true
      this.reportPersistence(error)
    }
    this.revision = revision
    if (!degraded) this.hooks.onPersistence('ok')

    this.hooks.onStatus()
    if (initial) {
      this.failScanErrors(scanErrors)
      return
    }

    const batch: VaultChangeBatch = Object.freeze({
      apiVersion: 1,
      generation: this.generation,
      revision,
      cause,
      upserts: Object.freeze(upserts.map((record) => record.path).sort()),
      removals: Object.freeze([...removals].sort()),
      metadataChanged: Object.freeze(metadataChanged),
      linkSourcesChanged: Object.freeze([...changes.sources]),
      errors: Object.freeze([
        ...upserts
          .filter((record) => record.parseError)
          .map((record) => record.parseError!),
        ...scanErrors,
      ]),
    })
    this.hooks.onChanged(batch)
    if (changes.sources.length > 0 || changes.targets.length > 0) {
      this.hooks.onResolved(
        Object.freeze({
          apiVersion: 1,
          generation: this.generation,
          revision,
          cause,
          sources: Object.freeze([...changes.sources]),
          targets: Object.freeze([...changes.targets]),
        }),
      )
    }
  }

  private failScanErrors(errors: readonly VaultFileError[]): void {
    for (const error of errors) {
      this.logger.warn(`scan warning: ${error.path}: ${error.message}`)
      this.hooks.onError({
        code: 'VAULT_IO_ERROR',
        message: error.message,
        path: error.path,
      })
    }
  }

  private reportPersistence(error: unknown): void {
    const info = toErrorInfo(error, 'VAULT_STORAGE_DEGRADED')
    this.logger.warn(`index persistence degraded: ${info.message}`)
    this.hooks.onPersistence('degraded')
    this.hooks.onError(info)
  }

  private skeletonMetadata(
    filePath: string,
    kind: VaultFileKind,
  ): VaultMetadata {
    const title = kind === 'note' ? filenameStem(filePath) : fileNameOf(filePath)
    return {
      title,
      aliases: [],
      tags: [],
      frontmatter: {},
      headings: [],
      attachment:
        kind === 'note'
          ? null
          : { mime: 'application/octet-stream' },
    }
  }

  private scanOptions() {
    return {
      exclude: this.config.exclude,
      blocked: this.config.blockedPaths,
      maxFiles: this.config.maxFiles,
    }
  }

  private updateDirectories(
    result: ScanResult,
    scope: ReconcileScope,
  ): void {
    if (scope.full) {
      this.directoryTargets.clear()
      for (const directory of result.directories) {
        this.directoryTargets.set(directory.path, directory.target)
      }
      return
    }
    const seen = new Set(result.directories.map((directory) => directory.path))
    for (const directory of result.directories) {
      this.directoryTargets.set(directory.path, directory.target)
    }
    for (const directory of scope.dirs) {
      for (const path of [...this.directoryTargets.keys()]) {
        if (
          path === directory ||
          path.startsWith(directory === '' ? '' : `${directory}/`)
        ) {
          if (!seen.has(path)) this.directoryTargets.delete(path)
        }
      }
    }
  }

  private inRemovalScope(path: string, scope: ReconcileScope): boolean {
    if (scope.full) return true
    if (scope.files.includes(path)) return true
    return scope.dirs.some((dir) => isUnder(path, dir))
  }

  private assertUsable(): void {
    if (this.disposed) {
      throw new VaultIndexError('VAULT_DISPOSED', 'Vault 索引已卸载')
    }
    if (this.signal.aborted) throw abortError()
  }

  private enqueue(task: () => Promise<void>, initial = false): Promise<void> {
    if (this.disposed) {
      return Promise.reject(
        new VaultIndexError('VAULT_DISPOSED', 'Vault 索引已卸载'),
      )
    }
    if (initial) this.hooks.onPhase('scanning')
    const run = this.queue.then(task, task)
    this.queue = run.catch((error) => {
      if (isAbort(error) || this.disposed) return
      const info = toErrorInfo(error)
      this.logger.warn(`index task failed: ${info.message}`)
      this.hooks.onError(info)
      if (!initial) this.hooks.onPhase('ready')
    })
    return run
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function isUnchanged(
  previous: VaultFileRecord,
  next: ScanFileEntry,
): boolean {
  if (previous.sourceVersion === '' || !next.version) return false
  if (previous.sourceVersion !== String(next.version)) return false
  if (previous.size !== next.size) return false
  if (previous.kind === 'note' && previous.parserVersion !== PARSER_VERSION) {
    return false
  }
  return true
}

function metadataFromNote(note: ParsedNote): VaultMetadata {
  return {
    title: note.title,
    aliases: note.aliases,
    tags: note.tags,
    frontmatter: note.frontmatter,
    headings: note.headings,
    attachment: null,
  }
}

function metadataSignature(record: VaultFileRecord): string {
  return JSON.stringify({
    kind: record.kind,
    size: record.size,
    metadata: record.metadata,
    links: record.links,
    parseError: record.parseError,
  })
}

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
  signal: AbortSignal,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const workers = Array.from(
    { length: Math.min(limit, Math.max(1, items.length)) },
    async () => {
      while (true) {
        if (signal.aborted) throw abortError()
        const index = next++
        if (index >= items.length) return
        results[index] = await fn(items[index] as T)
      }
    },
  )
  await Promise.all(workers)
  return results
}

function abortError(): VaultIndexError {
  return new VaultIndexError('VAULT_SCAN_ABORTED', '索引任务已取消')
}

function isAbort(error: unknown): boolean {
  return (
    error instanceof VaultIndexError &&
    (error.code === 'VAULT_SCAN_ABORTED' || error.code === 'VAULT_SUPERSEDED')
  )
}

export function summarizeRecord(record: VaultFileRecord) {
  return {
    path: record.path,
    name: fileNameOf(record.path),
    extension: extensionOf(record.path),
    kind: record.kind,
    size: record.size,
    contentHash: record.contentHash,
    title: record.metadata.title,
    tags: record.metadata.tags,
    aliasCount: record.metadata.aliases.length,
    linkCount: record.links.length,
    indexedAt: record.indexedAt,
    parseError: record.parseError,
  }
}

export type { VaultFileKind }
