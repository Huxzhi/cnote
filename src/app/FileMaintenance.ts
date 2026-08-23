import type { MetadataCache } from '../metadata/metadataCache.ts'
import type { Vault } from '../vault/VaultRuntime.ts'
import type { Workspace } from '../workspace/workspace.ts'

const FILE_POLL_INTERVAL = 5 * 60_000
const FILE_OBSERVER_VERIFY_INTERVAL = 30 * 60_000

export interface FileMaintenanceOptions {
  workspace: Workspace
  vault: Vault
  metadataCache: MetadataCache
  hasNativeWatcher: boolean
  isBackgroundScanningEnabled: () => boolean
}

/** Owns periodic file verification for one running App. */
export class FileMaintenance {
  private readonly workspace: Workspace
  private readonly vault: Vault
  private readonly metadataCache: MetadataCache
  private readonly hasNativeWatcher: boolean
  private readonly isBackgroundScanningEnabled: () => boolean
  private timer: ReturnType<typeof setInterval> | null = null
  private running: Promise<void> | null = null
  private lastRunAt = 0

  constructor(options: FileMaintenanceOptions) {
    this.workspace = options.workspace
    this.vault = options.vault
    this.metadataCache = options.metadataCache
    this.hasNativeWatcher = options.hasNativeWatcher
    this.isBackgroundScanningEnabled = options.isBackgroundScanningEnabled
  }

  start(): void {
    this.restart()
  }

  restart(): void {
    this.stop()
    void this.run()
    this.timer = setInterval(
      () => void this.run(),
      this.hasNativeWatcher
        ? FILE_OBSERVER_VERIFY_INTERVAL
        : FILE_POLL_INTERVAL,
    )
    const timer = this.timer as unknown as { unref?: () => void }
    timer.unref?.()
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
    this.running = null
  }

  verifyWhenVisible(): void {
    if (!this.hasNativeWatcher && Date.now() - this.lastRunAt >= 60_000)
      void this.run()
  }

  private run(): Promise<void> {
    if (this.running) return this.running
    this.lastRunAt = Date.now()
    const scan = (async () => {
      if (this.isBackgroundScanningEnabled()) {
        await this.vault.rebuild()
        if (!this.isBackgroundScanningEnabled()) return
        await this.metadataCache.rebuild()
        return
      }
      const path = activeFilePath(this.workspace)
      if (path) await this.metadataCache.refreshFile(path)
    })().catch((error) => {
      console.error('File maintenance failed:', error)
    })
    this.running = scan
    void scan.finally(() => {
      if (this.running === scan) this.running = null
    })
    return scan
  }
}

function activeFilePath(workspace: Workspace): string | null {
  const state = workspace.activeLeaf?.getViewState()?.state
  if (!state || typeof state !== 'object' || Array.isArray(state)) return null
  const path = (state as { path?: unknown }).path
  return typeof path === 'string' && path !== '' ? path : null
}
