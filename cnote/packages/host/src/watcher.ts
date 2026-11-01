/**
 * Change detection for the active Vault.
 *
 * `ctx.fs.watch` observes one directory's direct children, not a recursive
 * tree. The watcher therefore watches every indexed directory while the count
 * stays within the configured limit, and otherwise degrades the *whole* index
 * to polling so no directory is silently left on a different freshness model.
 * @module dsh-vault-index/watcher
 */

import type { FileSystem } from '@deepseek-ai/dsh-fs'
import type { WatchMode } from './config.ts'
import type { VaultIndexErrorInfo } from './errors.ts'
import type { ScanDirectory } from './scanner.ts'

export interface VaultWatcherCallbacks {
  onDirectoryChanged(directory: string): void
  onPoll(): void
  onFallback(reason: string): void
  onError(error: VaultIndexErrorInfo): void
}

export interface VaultWatcherOptions {
  fs: FileSystem
  mode: WatchMode
  debounceMs: number
  pollIntervalMs: number
  maxDirectoryWatchers: number
  signal: AbortSignal
  callbacks: VaultWatcherCallbacks
}

export class VaultWatcher {
  private readonly options: VaultWatcherOptions
  private readonly watchers = new Map<string, () => Promise<void>>()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private directories: ScanDirectory[] = []
  private effectiveMode: 'directories' | 'poll' | 'off' = 'off'
  private pollTimer: ReturnType<typeof setInterval> | null = null
  private disposed = false
  private starting = Promise.resolve()

  constructor(options: VaultWatcherOptions) {
    this.options = options
    options.signal.addEventListener('abort', () => {
      void this.dispose()
    })
  }

  /** Reconcile watchers/poller with the latest directory list. */
  setDirectories(directories: readonly ScanDirectory[]): Promise<void> {
    if (this.disposed) return Promise.resolve()
    this.directories = [...directories].sort((a, b) =>
      a.path.localeCompare(b.path),
    )
    this.starting = this.starting.then(() => this.applyMode())
    return this.starting
  }

  private assertMode(): 'directories' | 'poll' | 'off' {
    if (this.options.mode === 'off') return 'off'
    if (this.options.mode === 'poll') return 'poll'
    if (
      this.options.mode === 'directories' ||
      this.options.mode === 'auto'
    ) {
      return this.directories.length <= this.options.maxDirectoryWatchers
        ? 'directories'
        : 'poll'
    }
    return 'poll'
  }

  private async applyMode(): Promise<void> {
    if (this.disposed) return
    const next = this.assertMode()
    if (next === this.effectiveMode) {
      if (next === 'directories') await this.syncWatchers()
      return
    }
    await this.stopAll()
    this.effectiveMode = next
    if (next === 'directories') {
      await this.syncWatchers()
    } else if (next === 'poll') {
      this.pollTimer = setInterval(
        () => this.options.callbacks.onPoll(),
        this.options.pollIntervalMs,
      )
    }
  }

  private async syncWatchers(): Promise<void> {
    if (this.disposed || this.effectiveMode !== 'directories') return
    const desired = new Set(this.directories.map((directory) => directory.path))
    for (const [path, close] of this.watchers) {
      if (!desired.has(path)) {
        this.watchers.delete(path)
        await close().catch(() => undefined)
      }
    }
    for (const directory of this.directories) {
      if (this.disposed) return
      if (this.watchers.has(directory.path)) continue
      try {
        const close = await this.options.fs.watch(
          directory.target,
          (error) => {
            if (error) {
              this.options.callbacks.onError({
                code: 'VAULT_IO_ERROR',
                message: `目录监听失败：${error.message}`,
                path: directory.path || '/',
              })
              return
            }
            this.schedule(directory.path)
          },
          this.options.signal,
        )
        if (
          this.disposed ||
          this.effectiveMode !== 'directories' ||
          !desired.has(directory.path)
        ) {
          await close().catch(() => undefined)
          continue
        }
        this.watchers.set(directory.path, close)
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error)
        this.options.callbacks.onFallback(message)
        await this.stopAll()
        this.effectiveMode = 'poll'
        this.pollTimer = setInterval(
          () => this.options.callbacks.onPoll(),
          this.options.pollIntervalMs,
        )
        return
      }
    }
  }

  private schedule(directory: string): void {
    const existing = this.timers.get(directory)
    if (existing) clearTimeout(existing)
    this.timers.set(
      directory,
      setTimeout(() => {
        this.timers.delete(directory)
        if (this.disposed) return
        this.options.callbacks.onDirectoryChanged(directory)
      }, this.options.debounceMs),
    )
  }

  private async stopAll(): Promise<void> {
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
    const closes = [...this.watchers.values()]
    this.watchers.clear()
    await Promise.all(closes.map((close) => close().catch(() => undefined)))
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    await this.starting.catch(() => undefined)
    await this.stopAll()
  }
}
