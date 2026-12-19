import type { OpfsVault } from '../../../vault/adapters/opfs.ts'
import { DirectWebDavSync, canPublish, type DirectResult } from './directWebDav.ts'
import { WebDavProvider } from './remoteProvider.ts'
import type { WebDavSyncConfig } from './syncConfig.ts'
import { SyncConfigStore } from './syncStorage.ts'

export function directProvider(config: WebDavSyncConfig, signal: AbortSignal): WebDavProvider {
  return new WebDavProvider(config, (url, init) => fetch(url, {
    ...init, redirect: config.openList && !init?.method ? 'follow' : 'error',
    credentials: 'omit', cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
  }))
}

/** Owns the connection lifetime and coalesces edits, including edits made during a PUT. */
export class WebDavSession {
  private readonly controller = new AbortController()
  private readonly vault: OpfsVault
  private readonly provider: WebDavProvider
  private readonly service: DirectWebDavSync
  private readonly status: (message: string) => void
  private timer?: ReturnType<typeof setTimeout>
  private running?: Promise<DirectResult>
  private needsRefresh = true
  private again = false
  private retryDelay = 5000

  constructor(vault: OpfsVault, config: WebDavSyncConfig, status: (message: string) => void) {
    this.vault = vault
    this.status = status
    this.provider = directProvider(config, this.controller.signal)
    this.service = new DirectWebDavSync(vault, this.provider, this.controller.signal)
  }

  start(): void {
    this.vault.setRemoteSource(this.provider)
    this.vault.setRemoteRefresh(async () => { await this.sync(true) }, (path, folder) => {
      if (canPublish(path)) this.schedule(folder)
    })
    const signal = this.controller.signal
    window.addEventListener('online', () => this.schedule(true), { signal })
    window.addEventListener('offline', () => this.status('离线 · 修改保存在 OPFS'), { signal })
  }

  stop(): void {
    this.controller.abort()
    clearTimeout(this.timer)
    this.vault.setRemoteRefresh(null)
    this.vault.setRemoteSource(null)
  }

  private schedule(refresh: boolean): void {
    if (this.controller.signal.aborted) return
    this.needsRefresh ||= refresh
    this.status(navigator.onLine ? '已存 OPFS · 等待上传' : '离线 · 修改保存在 OPFS')
    clearTimeout(this.timer)
    this.timer = setTimeout(() => { void this.sync(false).catch(() => {}) }, 350)
  }

  sync(refresh: boolean): Promise<DirectResult> {
    this.needsRefresh ||= refresh
    clearTimeout(this.timer)
    if (this.running) {
      this.again = true
      return this.running
    }
    this.running = this.drain().finally(() => { this.running = undefined })
    return this.running
  }

  private retry(message: string): void {
    if (this.controller.signal.aborted) return
    this.status(`已存 OPFS · ${message}`)
    if (!navigator.onLine) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => { void this.sync(false).catch(() => {}) }, this.retryDelay)
    this.retryDelay = Math.min(this.retryDelay * 2, 120000)
  }

  private async drain(): Promise<DirectResult> {
    const signal = this.controller.signal
    let result: DirectResult
    do {
      this.again = false
      const refresh = this.needsRefresh
      this.needsRefresh = false
      try {
        signal.throwIfAborted()
        if (!navigator.onLine) throw new Error('离线，联网后重试')
        this.status('同步中…')
        const run = async () => {
          const saved = await new SyncConfigStore(this.vault.cacheKey).load()
          if (saved.provider !== 'webdav' || !saved.direct ||
            new WebDavProvider(saved).id !== this.provider.id)
            throw new Error('连接已在其他页面更改，请重新打开本库')
          if (!refresh) await this.vault.restoreDeviceState()
          return this.service.run(refresh)
        }
        result = navigator.locks
          ? await navigator.locks.request(`cnote:direct:${this.vault.cacheKey}`, { signal }, run)
          : await run()
        signal.throwIfAborted()
        if (result.errors.length) {
          this.needsRefresh ||= refresh
          this.retry(result.errors[0])
        } else {
          this.retryDelay = 5000
          this.status(result.conflicts.length
            ? `${result.conflicts.length} 个冲突 · 已保留本地，见同步设置`
            : '已同步')
        }
      } catch (error) {
        this.needsRefresh ||= refresh
        this.retry(error instanceof Error ? error.message : String(error))
        throw error
      }
    } while (this.again)
    return result
  }
}
