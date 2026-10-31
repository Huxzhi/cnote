/**
 * `ctx.vaultIndex`: the one public entry point of the plugin.
 *
 * The service owns configuration, lifecycle and public surfaces; scanning,
 * parsing, persistence and link resolution live in {@link VaultIndexer}.
 * @module dsh-vault-index/service
 */

import { Service } from '@deepseek-ai/cordis'
import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs'
import type {
  LinkResolution,
  VaultBacklink,
  VaultChangeBatch,
  VaultConfigChange,
  VaultFilePage,
  VaultFileSnapshot,
  VaultIndexService,
  VaultIndexStatus,
  VaultLink,
  VaultMetadata,
  VaultQuery,
  VaultResolvedBatch,
} from './api.ts'
import type { Config, VaultConfigSnapshot } from './config.ts'
import { readConfig } from './config.ts'
import type { VaultHostContext } from './context.ts'
import {
  VaultIndexError,
  describeCause,
  freezeErrorInfo,
  fsErrorCode,
  toErrorInfo,
  type VaultIndexErrorInfo,
} from './errors.ts'
import { summarizeRecord, VaultIndexer } from './indexer.ts'
import type { VaultFileRecord } from './parser/types.ts'
import { normalizeVaultPath } from './paths.ts'
import { scanVault, type ScanDirectory } from './scanner.ts'
import { StatusTracker } from './status.ts'
import { openVaultStore, type VaultStore } from './store.ts'
import { VaultWatcher } from './watcher.ts'

const WAIT_TIMEOUT_MS = 2000

interface ReadyWaiter {
  generation: number
  resolve(): void
  reject(error: unknown): void
}

export class VaultIndexServiceImpl
  extends Service
  implements VaultIndexService
{
  readonly apiVersion = 1

  private readonly config: Config
  private readonly tracker = new StatusTracker()
  private readonly logger: { warn(message: string): void }

  private generation = 0
  private configSnapshot: VaultConfigSnapshot
  private indexer: VaultIndexer | null = null
  private store: VaultStore | null = null
  private watcher: VaultWatcher | null = null
  private watcherEpoch = 0
  private abort: AbortController | null = null
  private activePath: string | null = null
  private lastDirectories: ScanDirectory[] = []
  private watchFallback = false
  private waiters: ReadyWaiter[] = []
  private configTimer: ReturnType<typeof setTimeout> | null = null
  private configEpoch = 0
  private fatalError: VaultIndexErrorInfo | null = null
  private configError: VaultIndexErrorInfo | null = null
  private disposed = false
  private readonly fs: FileSystem
  private readonly host: VaultHostContext

  constructor(ctx: VaultHostContext, config: Config) {
    super(
      ctx as unknown as ConstructorParameters<typeof Service>[0],
      'vaultIndex',
    )
    this.host = ctx
    this.config = config
    this.fs = ctx.fs
    this.configSnapshot = readConfig(config)
    this.logger = {
      warn: (message: string) => ctx.logger('vault-index').warn(message),
    }
  }

  get status(): VaultIndexStatus {
    return this.tracker.current
  }

  async start(): Promise<void> {
    const snapshot = this.configSnapshot
    this.syncStatus({
      configuredPath: snapshot.vaultPath || null,
    })
    if (snapshot.pathError) {
      this.applyConfigError(
        new VaultIndexError('VAULT_PATH_INVALID', snapshot.pathError),
        snapshot,
      )
      return
    }
    if (snapshot.vaultPath === '') {
      this.syncStatus({ phase: 'unconfigured', ready: false, settled: true })
      return
    }
    this.generation = 1
    this.syncStatus({
      generation: this.generation,
      configuredPath: snapshot.vaultPath,
      phase: 'opening',
      ready: false,
      settled: false,
    })
    await this.openGeneration(snapshot, true)
  }

  /** Called for `loader/volatile-update`; coalesces a burst of field edits. */
  onConfigUpdate(): void {
    if (this.disposed || this.configTimer) return
    this.configTimer = setTimeout(() => {
      this.configTimer = null
      void this.applyConfig()
    }, 0)
  }

  whenReady(): Promise<void> {
    if (this.disposed) {
      return Promise.reject(
        new VaultIndexError('VAULT_DISPOSED', 'Vault 索引已卸载'),
      )
    }
    if (this.status.ready) return Promise.resolve()
    if (this.configSnapshot.pathError) {
      return Promise.reject(
        new VaultIndexError(
          'VAULT_PATH_INVALID',
          this.configSnapshot.pathError,
        ),
      )
    }
    const fatal = this.fatalError ?? this.configError
    if (fatal) {
      return Promise.reject(
        new VaultIndexError(fatal.code, fatal.message, fatal.path),
      )
    }
    if (
      this.status.phase === 'unconfigured' &&
      this.configSnapshot.vaultPath === ''
    ) {
      return Promise.reject(
        new VaultIndexError(
          'VAULT_NOT_CONFIGURED',
          '尚未配置 Vault 路径',
        ),
      )
    }
    return new Promise<void>((resolve, reject) => {
      this.waiters.push({
        generation: this.generation,
        resolve,
        reject,
      })
    })
  }

  whenSettled(): Promise<void> {
    if (this.disposed) {
      return Promise.reject(
        new VaultIndexError('VAULT_DISPOSED', 'Vault 索引已卸载'),
      )
    }
    return this.indexer?.whenSettled() ?? Promise.resolve()
  }

  listFiles(query: VaultQuery = {}): VaultFilePage {
    const indexer = this.readyIndexer()
    if (!indexer) {
      return emptyPage(this.generation, this.revision())
    }

    const folder = query.folder === undefined
      ? undefined
      : normalizeVaultPath(query.folder)
    if (folder === null) {
      throw new VaultIndexError(
        'VAULT_PATH_INVALID',
        `无效的目录查询：${query.folder}`,
        query.folder,
      )
    }
    const tag = query.tag?.trim().toLowerCase()
    const extension = query.extension?.trim().replace(/^\./, '').toLowerCase()
    const kind = query.kind

    const items: VaultFileRecord[] = []
    for (const record of indexer.records()) {
      if (kind && record.kind !== kind) continue
      if (extension && !record.path.toLowerCase().endsWith(`.${extension}`)) {
        continue
      }
      if (folder && !isInFolder(record.path, folder)) continue
      if (
        tag &&
        !record.metadata.tags.some((value) => value.toLowerCase() === tag)
      ) {
        continue
      }
      items.push(record)
    }
    items.sort((a, b) => comparePath(a.path, b.path))

    const cursor = decodeCursor(query.cursor)
    if (cursor) {
      if (
        cursor.generation !== this.generation ||
        cursor.revision !== indexer.currentRevision
      ) {
        throw new VaultIndexError(
          'VAULT_CURSOR_STALE',
          '索引已更新，游标失效',
        )
      }
    }

    const limit = clampLimit(query.limit)
    const start = cursor
      ? items.findIndex((record) => record.path > cursor.last)
      : 0
    const offset = start < 0 ? items.length : start
    const page = items.slice(offset, offset + limit)
    const hasMore = offset + page.length < items.length
    const last = page[page.length - 1]?.path
    return Object.freeze({
      generation: this.generation,
      revision: indexer.currentRevision,
      total: items.length,
      items: Object.freeze(page.map(freezeSummary)),
      nextCursor:
        hasMore && last
          ? encodeCursor({
              generation: this.generation,
              revision: indexer.currentRevision,
              last,
            })
          : null,
    })
  }

  getFile(path: string): VaultFileSnapshot | null {
    const record = this.readyRecord(path)
    if (!record) return null
    const indexer = this.indexer
    const snapshot: VaultFileSnapshot = {
      ...freezeSummary(record),
      metadata: freezeMetadata(record.metadata),
      outgoing: Object.freeze(
        (indexer?.links.getOutgoing(record.path) ?? []).map((link) =>
          Object.freeze({ ...link }),
        ),
      ),
    }
    return Object.freeze(snapshot)
  }

  getMetadata(path: string): VaultMetadata | null {
    const record = this.readyRecord(path)
    return record ? freezeMetadata(record.metadata) : null
  }

  getOutgoingLinks(path: string): readonly VaultLink[] {
    const indexer = this.readyIndexer()
    const record = this.readyRecord(path)
    if (!indexer || !record) return Object.freeze([])
    return Object.freeze(
      indexer.links
        .getOutgoing(record.path)
        .map((link) => Object.freeze({ ...link })),
    )
  }

  getBacklinks(path: string): readonly VaultBacklink[] {
    const indexer = this.readyIndexer()
    const record = this.readyRecord(path)
    if (!indexer || !record) return Object.freeze([])
    return freezeBacklinks(indexer.links.getBacklinks(record.path))
  }

  resolveLink(target: string, from?: string): LinkResolution {
    const indexer = this.readyIndexer()
    if (!indexer) return { kind: 'missing' }
    const source = from === undefined ? undefined : normalizeVaultPath(from)
    if (source === null) return { kind: 'missing' }
    return indexer.links.resolve(target, source ?? undefined)
  }

  getTags(): readonly string[] {
    const indexer = this.readyIndexer()
    if (!indexer) return Object.freeze([])
    return Object.freeze(indexer.links.getTags())
  }

  findByTag(
    tag: string,
    query: Omit<VaultQuery, 'tag'> = {},
  ): VaultFilePage {
    return this.listFiles({ ...query, tag })
  }

  async refresh(paths?: readonly string[]): Promise<void> {
    if (this.disposed) {
      throw new VaultIndexError('VAULT_DISPOSED', 'Vault 索引已卸载')
    }
    const indexer = this.indexer
    if (!indexer) {
      throw new VaultIndexError(
        'VAULT_NOT_CONFIGURED',
        '尚未配置 Vault 路径',
      )
    }
    if (paths === undefined) await indexer.refreshAll('manual')
    else await indexer.refreshPaths(paths, 'manual')
    this.syncStatus()
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    if (this.configTimer) {
      clearTimeout(this.configTimer)
      this.configTimer = null
    }
    this.rejectWaiters(
      new VaultIndexError('VAULT_DISPOSED', 'Vault 索引已卸载'),
    )
    await this.releaseGeneration()
    this.syncStatus({
      phase: 'disposed',
      ready: false,
      settled: true,
      activePath: null,
    })
  }

  // ── Configuration / generation ────────────────────────────────────────────

  private async applyConfig(): Promise<void> {
    if (this.disposed) return
    const snapshot = readConfig(this.config)
    const previous = this.configSnapshot
    this.configSnapshot = snapshot
    this.configEpoch++

    if (snapshot.pathError) {
      this.applyConfigError(
        new VaultIndexError('VAULT_PATH_INVALID', snapshot.pathError),
        snapshot,
      )
      return
    }

    if (snapshot.vaultPath === '') {
      await this.deactivate()
      return
    }

    const samePath =
      this.activePath !== null &&
      this.indexer !== null &&
      this.status.ready &&
      sameFsPath(snapshot.vaultPath, this.activePath)
    if (!samePath) {
      await this.openGeneration(snapshot)
      return
    }

    // Same Vault: no generation switch. Reconcile only what changed.
    this.configError = null
    this.fatalError = null
    this.syncStatus({
      configuredPath: snapshot.vaultPath,
      configError: null,
    })
    this.emitConfigChange(null)
    const indexer = this.indexer
    if (indexer) {
      indexer.updateConfig(snapshot)
      if (!sameStrings(previous.exclude, snapshot.exclude)) {
        void indexer.refreshAll('config').catch((error) => {
          this.reportRuntimeError(error)
        })
      }
      if (
        previous.watchMode !== snapshot.watchMode ||
        previous.debounceMs !== snapshot.debounceMs ||
        previous.pollIntervalMs !== snapshot.pollIntervalMs ||
        previous.maxDirectoryWatchers !== snapshot.maxDirectoryWatchers
      ) {
        void this.startWatcher(this.lastDirectories)
      }
    }
  }

  private async deactivate(): Promise<void> {
    this.syncStatus({
      configuredPath: null,
      revision: 0,
      phase: 'unconfigured',
      ready: false,
      settled: true,
      activePath: null,
      lastError: null,
      configError: null,
      fileCount: 0,
      noteCount: 0,
      attachmentCount: 0,
      linkCount: 0,
      unresolvedLinkCount: 0,
      pendingFiles: 0,
    })
    this.rejectWaiters(
      new VaultIndexError('VAULT_NOT_CONFIGURED', 'Vault 路径已清空'),
    )
    this.activePath = null
    this.lastDirectories = []
    this.abort?.abort()
    await this.releaseGeneration()
    this.generation++
    this.syncStatus({ generation: this.generation })
    this.emitConfigChange(null)
  }

  private async openGeneration(
    snapshot: VaultConfigSnapshot,
    reuseGeneration = false,
  ): Promise<void> {
    const epoch = ++this.configEpoch
    let validated: { path: string; target: FsTarget }
    try {
      validated = await this.validatePath(snapshot.vaultPath)
    } catch (error) {
      if (epoch !== this.configEpoch || this.disposed) return
      this.applyConfigError(error, snapshot)
      return
    }
    if (epoch !== this.configEpoch || this.disposed) return

    const generation = reuseGeneration ? this.generation : ++this.generation
    this.configSnapshot = snapshot
    this.configError = null
    this.fatalError = null
    this.watchFallback = false
    this.activePath = validated.path
    this.syncStatus({
      generation,
      revision: 0,
      configuredPath: snapshot.vaultPath,
      activePath: validated.path,
      phase: 'opening',
      ready: false,
      settled: false,
      lastError: null,
      configError: null,
      persistence: 'ok',
      fileCount: 0,
      noteCount: 0,
      attachmentCount: 0,
      linkCount: 0,
      unresolvedLinkCount: 0,
      pendingFiles: 0,
    })
    if (!reuseGeneration) {
      this.rejectWaiters(
        new VaultIndexError(
          'VAULT_SUPERSEDED',
          'Vault 索引已切换到新的 generation',
        ),
        generation - 1,
      )
    }
    this.emitConfigChange(null)

    await this.releaseGeneration()
    if (generation !== this.generation || this.disposed) return

    this.activePath = validated.path
    const abort = new AbortController()
    this.abort = abort

    let store: VaultStore
    try {
      store = await openVaultStore(this.host.storageDomain, validated.path)
    } catch (error) {
      if (generation !== this.generation || this.disposed) return
      const info = toErrorInfo(error, 'VAULT_STORAGE_FAILED')
      this.fatalError = info
      this.syncStatus({
        phase: 'error',
        ready: false,
        settled: true,
        persistence: 'unavailable',
        lastError: info,
      })
      this.rejectWaiters(error)
      this.emitError(info)
      return
    }
    if (generation !== this.generation || this.disposed) {
      await store.close().catch(() => undefined)
      return
    }
    this.store = store

    const indexer = new VaultIndexer({
      fs: this.fs,
      rootPath: validated.path,
      rootTarget: validated.target,
      store,
      config: snapshot,
      generation,
      signal: abort.signal,
      logger: this.logger,
      hooks: {
        onPhase: (phase) => {
          if (generation !== this.generation) return
          this.syncStatus(
            phase === 'ready'
              ? {
                  phase: 'ready',
                  settled: true,
                  lastSettledAt: Date.now(),
                }
              : { phase, settled: false },
          )
        },
        onStatus: () => {
          if (generation !== this.generation) return
          this.syncStatus()
        },
        onChanged: (batch) => {
          if (generation !== this.generation) return
          this.syncStatus()
          // `ready` is the first usable snapshot; never leak queued work ahead
          // of it (for example a manual refresh requested during opening).
          if (this.status.ready) this.emitChanged(batch)
        },
        onResolved: (batch) => {
          if (generation !== this.generation) return
          if (this.status.ready) this.emitResolved(batch)
        },
        onError: (info) => {
          if (generation !== this.generation) return
          this.syncStatus({ lastError: info })
          this.emitError(info)
        },
        onPersistence: (state) => {
          if (generation !== this.generation) return
          this.syncStatus({ persistence: state })
        },
        onDirectories: (directories) => {
          if (generation !== this.generation) return
          this.lastDirectories = [...directories]
          void this.watcher?.setDirectories(directories)
        },
      },
    })
    this.indexer = indexer
    this.syncStatus({ persistence: 'ok' })

    try {
      this.syncStatus({ phase: 'scanning', settled: false })
      const result = await scanVault(
        this.fs,
        validated.target,
        {
          exclude: snapshot.exclude,
          maxFiles: snapshot.maxFiles,
        },
        abort.signal,
      )
      if (generation !== this.generation || this.disposed) return
      this.lastDirectories = result.directories
      this.syncStatus({ phase: 'resolving' })
      await indexer.initialScan(result)
      if (generation !== this.generation || this.disposed) return
      const now = Date.now()
      this.syncStatus({
        phase: 'ready',
        ready: true,
        settled: true,
        lastReadyAt: now,
        lastSettledAt: now,
        lastError: null,
        configError: null,
      })
      this.resolveWaiters()
      this.emitReady(this.status)
      await this.startWatcher(result.directories)
    } catch (error) {
      if (generation !== this.generation || this.disposed) return
      if (
        error instanceof VaultIndexError &&
        (error.code === 'VAULT_SCAN_ABORTED' ||
          error.code === 'VAULT_SUPERSEDED')
      ) {
        return
      }
      const info = toErrorInfo(error)
      this.fatalError = info
      this.syncStatus({
        phase: 'error',
        ready: false,
        settled: true,
        lastError: info,
      })
      this.rejectWaiters(error)
      this.emitError(info)
    }
  }

  private applyConfigError(
    error: unknown,
    snapshot: VaultConfigSnapshot,
  ): void {
    const info = toErrorInfo(
      error,
      error instanceof VaultIndexError ? undefined : 'VAULT_PATH_INVALID',
    )
    this.configError = info
    if (this.indexer) {
      // Keep serving the healthy generation; only surface the config error.
      this.syncStatus({
        configuredPath: snapshot.vaultPath || null,
        configError: info,
      })
    } else {
      this.fatalError = info
      this.syncStatus({
        configuredPath: snapshot.vaultPath || null,
        phase: 'error',
        ready: false,
        settled: true,
        configError: info,
        lastError: null,
      })
      this.rejectWaiters(error)
    }
    this.emitConfigChange(info)
  }

  private async validatePath(
    vaultPath: string,
  ): Promise<{ path: string; target: FsTarget }> {
    const controller = new AbortController()
    try {
      const info = await this.fs.lstat(vaultPath, undefined, controller.signal)
      if (!info) {
        throw new VaultIndexError(
          'VAULT_NOT_FOUND',
          `Vault 路径不存在：${vaultPath}`,
        )
      }
      if (info.type === 'symlink') {
        const target = await this.fs.resolve(vaultPath, {
          signal: controller.signal,
        })
        const resolved = await this.fs.stat(target, controller.signal)
        if (!resolved) {
          throw new VaultIndexError(
            'VAULT_NOT_FOUND',
            `Vault 符号链接目标不存在：${vaultPath}`,
          )
        }
        if (resolved.type !== 'directory') {
          throw new VaultIndexError(
            'VAULT_NOT_DIRECTORY',
            `Vault 路径不是目录：${vaultPath}`,
          )
        }
        await this.fs.listDir(target, controller.signal)
        return { path: vaultPath, target }
      }
      if (info.type !== 'directory') {
        throw new VaultIndexError(
          'VAULT_NOT_DIRECTORY',
          `Vault 路径不是目录：${vaultPath}`,
        )
      }
      const target = await this.fs.resolve(vaultPath, {
        signal: controller.signal,
      })
      await this.fs.listDir(target, controller.signal)
      return { path: vaultPath, target }
    } catch (error) {
      if (error instanceof VaultIndexError) throw error
      throw pathError(error, vaultPath)
    }
  }

  // ── Watcher ───────────────────────────────────────────────────────────────

  private async startWatcher(
    directories: readonly ScanDirectory[],
  ): Promise<void> {
    if (this.disposed || !this.indexer || !this.abort) return
    const token = ++this.watcherEpoch
    await this.watcher?.dispose()
    if (this.disposed || token !== this.watcherEpoch) return
    const generation = this.generation
    const mode = this.watchFallback ? 'poll' : this.configSnapshot.watchMode
    const watcher = new VaultWatcher({
      fs: this.fs,
      mode,
      debounceMs: this.configSnapshot.debounceMs,
      pollIntervalMs: this.configSnapshot.pollIntervalMs,
      maxDirectoryWatchers: this.configSnapshot.maxDirectoryWatchers,
      signal: this.abort.signal,
      callbacks: {
        onDirectoryChanged: (directory) => {
          if (generation !== this.generation) return
          void this.indexer
            ?.refreshDirectory(directory, 'watch')
            .catch((error) => this.reportRuntimeError(error))
        },
        onPoll: () => {
          if (generation !== this.generation) return
          void this.indexer
            ?.refreshAll('watch')
            .catch((error) => this.reportRuntimeError(error))
        },
        onFallback: (reason) => {
          if (generation !== this.generation) return
          this.watchFallback = true
          this.logger.warn(`directory watch unavailable: ${reason}`)
          this.emitError({
            code: 'VAULT_IO_ERROR',
            message: '目录监听不可用，已降级为轮询',
          })
          void this.startWatcher(this.lastDirectories)
        },
        onError: (error) => {
          if (generation !== this.generation) return
          this.syncStatus({ lastError: error })
          this.emitError(error)
        },
      },
    })
    this.watcher = watcher
    await watcher.setDirectories(directories)
    if (token !== this.watcherEpoch || this.watcher !== watcher) {
      await watcher.dispose()
    }
  }

  // ── Public event emission ─────────────────────────────────────────────────

  private emitReady(status: VaultIndexStatus): void {
    this.safeEmit('vault-index/ready', status)
  }

  private emitChanged(batch: VaultChangeBatch): void {
    this.safeEmit('vault-index/changed', batch)
  }

  private emitResolved(batch: VaultResolvedBatch): void {
    this.safeEmit('vault-index/resolved', batch)
  }

  private emitError(error: VaultIndexErrorInfo): void {
    this.safeEmit('vault-index/error', freezeErrorInfo(error))
  }

  private emitConfigChange(error: VaultIndexErrorInfo | null): void {
    const change: VaultConfigChange = Object.freeze({
      apiVersion: 1,
      generation: this.generation,
      configuredPath: this.configSnapshot.vaultPath || null,
      activePath: this.activePath,
      error: freezeErrorInfo(error),
    })
    this.safeEmit('vault-index/config-changed', change)
  }

  private safeEmit(name: string, payload: unknown): void {
    try {
      const emit = this.host.emit as (
        event: string,
        value: unknown,
      ) => void
      emit.call(this.host, name, payload)
    } catch (error) {
      this.logger.warn(
        `event listener failed (${name}): ${describeCause(error)}`,
      )
    }
  }

  // ── Status / lifecycle helpers ────────────────────────────────────────────

  private syncStatus(patch: Partial<VaultIndexStatus> = {}): void {
    const counts = this.indexer?.counts
    this.tracker.update({
      generation: this.generation,
      revision: this.indexer?.currentRevision ?? this.tracker.current.revision,
      ...(counts ?? {}),
      ...patch,
    })
  }

  private revision(): number {
    return this.indexer?.currentRevision ?? this.tracker.current.revision
  }

  private readyIndexer(): VaultIndexer | null {
    return this.status.ready ? this.indexer : null
  }

  private readyRecord(path: string): VaultFileRecord | null {
    const indexer = this.readyIndexer()
    if (!indexer) return null
    const normalized = normalizeVaultPath(path)
    if (normalized === null || normalized === '') return null
    return indexer.getRecord(normalized) ?? null
  }

  private resolveWaiters(): void {
    const waiters = this.waiters
    this.waiters = []
    for (const waiter of waiters) waiter.resolve()
  }

  private rejectWaiters(error: unknown, generation?: number): void {
    const waiters = this.waiters
    this.waiters = []
    for (const waiter of waiters) {
      if (generation !== undefined && waiter.generation !== generation) {
        this.waiters.push(waiter)
        continue
      }
      waiter.reject(error)
    }
  }

  private async releaseGeneration(): Promise<void> {
    const watcher = this.watcher
    const indexer = this.indexer
    const store = this.store
    this.watcher = null
    this.indexer = null
    this.store = null
    this.abort?.abort()
    this.abort = null
    await watcher?.dispose().catch(() => undefined)
    if (indexer) {
      await Promise.race([
        indexer.dispose(),
        delay(WAIT_TIMEOUT_MS),
      ]).catch(() => undefined)
    }
    await store?.close().catch((error) => {
      this.logger.warn(`storage close failed: ${describeCause(error)}`)
    })
  }

  private reportRuntimeError(error: unknown): void {
    if (this.disposed) return
    if (
      error instanceof VaultIndexError &&
      (error.code === 'VAULT_SCAN_ABORTED' ||
        error.code === 'VAULT_SUPERSEDED' ||
        error.code === 'VAULT_DISPOSED')
    ) {
      return
    }
    const info = toErrorInfo(error)
    this.logger.warn(`index refresh failed: ${info.message}`)
    this.syncStatus({ lastError: info })
    this.emitError(info)
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function emptyPage(generation: number, revision: number): VaultFilePage {
  return Object.freeze({
    generation,
    revision,
    total: 0,
    items: Object.freeze([]),
    nextCursor: null,
  })
}

interface CursorPayload {
  generation: number
  revision: number
  last: string
}

function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
}

function decodeCursor(value: string | null | undefined): CursorPayload | null {
  if (!value) return null
  try {
    const parsed = JSON.parse(
      Buffer.from(value, 'base64url').toString('utf8'),
    ) as unknown
    if (
      parsed === null ||
      typeof parsed !== 'object' ||
      typeof (parsed as CursorPayload).generation !== 'number' ||
      typeof (parsed as CursorPayload).revision !== 'number' ||
      typeof (parsed as CursorPayload).last !== 'string'
    ) {
      throw new Error('bad cursor')
    }
    return parsed as CursorPayload
  } catch {
    throw new VaultIndexError('VAULT_CURSOR_STALE', '无效的分页游标')
  }
}

function clampLimit(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 200
  return Math.min(1000, Math.max(1, Math.trunc(value)))
}

function isInFolder(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`)
}

function comparePath(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function freezeSummary(record: VaultFileRecord) {
  const summary = summarizeRecord(record)
  return Object.freeze({
    ...summary,
    tags: Object.freeze([...summary.tags]),
    parseError: freezeErrorInfo(summary.parseError),
  })
}

function freezeMetadata(metadata: VaultMetadata): VaultMetadata {
  return deepFreeze({
    ...metadata,
    aliases: [...metadata.aliases],
    tags: [...metadata.tags],
    headings: metadata.headings.map((heading) => ({ ...heading })),
    attachment: metadata.attachment ? { ...metadata.attachment } : null,
    frontmatter: { ...metadata.frontmatter },
  })
}

function freezeBacklinks(
  backlinks: readonly VaultBacklink[],
): readonly VaultBacklink[] {
  return Object.freeze(
    backlinks.map((backlink) =>
      Object.freeze({
        source: backlink.source,
        links: Object.freeze(
          backlink.links.map((link) => Object.freeze({ ...link })),
        ),
      }),
    ),
  )
}

export function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Object.isFrozen(value)) return value
  Object.freeze(value)
  for (const key of Object.keys(value)) {
    deepFreeze((value as Record<string, unknown>)[key])
  }
  return value
}

function pathError(error: unknown, vaultPath: string): VaultIndexError {
  switch (fsErrorCode(error)) {
    case 'VAULT_NOT_FOUND':
      return new VaultIndexError(
        'VAULT_NOT_FOUND',
        `Vault 路径不存在：${vaultPath}`,
        undefined,
        { cause: error },
      )
    case 'VAULT_NOT_DIRECTORY':
      return new VaultIndexError(
        'VAULT_NOT_DIRECTORY',
        `Vault 路径不是目录：${vaultPath}`,
        undefined,
        { cause: error },
      )
    case 'VAULT_PERMISSION_DENIED':
      return new VaultIndexError(
        'VAULT_PERMISSION_DENIED',
        `没有读取 Vault 的权限：${vaultPath}`,
        undefined,
        { cause: error },
      )
    default:
      return new VaultIndexError(
        'VAULT_IO_ERROR',
        `无法读取 Vault：${describeCause(error)}`,
        undefined,
        { cause: error },
      )
  }
}

function sameFsPath(a: string, b: string): boolean {
  return process.platform === 'win32'
    ? a.toLowerCase() === b.toLowerCase()
    : a === b
}

function sameStrings(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms).unref())
}

