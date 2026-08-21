import { Download, Settings } from 'lucide'
import { CommandManager } from './commands.ts'
import { EditableFileView } from './components/FileView.ts'
import { Notice } from './components/Notice.ts'
import { DragManager } from './drag/DragManager.ts'
import { Events } from './events.ts'
import { FileManager } from './fileManager.ts'
import { DatabaseArchive, MapDatabase } from './lib/db/index.ts'
import {
  type CachedContentMetadata,
  isCachedContentMetadata,
  MetadataCache,
} from './metadata/metadataCache.ts'
import { CalendarPlugin } from './plugins/calendar/calendar.ts'
import { BacklinksPlugin } from './plugins/core/backlinks/backlinks.ts'
import { BasesPlugin } from './plugins/core/bases/bases.ts'
import { DailyNotesPlugin } from './plugins/core/daily-notes/dailyNotes.ts'
import { MarkdownEditorPlugin } from './plugins/core/editor/markdownEditor.ts'
import { FileExplorerPlugin } from './plugins/core/file-explorer/fileExplorer.ts'
import { ImageViewerPlugin } from './plugins/core/image-viewer/imageViewerPlugin.ts'
import { PdfViewerPlugin } from './plugins/core/pdf-viewer/pdfViewerPlugin.ts'
import { SearchPlugin } from './plugins/core/search/search.ts'
import { SyncPlugin } from './plugins/core/sync/syncPlugin.ts'
import { TagsPlugin } from './plugins/core/tags/tags.ts'
import { TemplatesPlugin } from './plugins/core/templates/templates.ts'
import { ExcalidrawPlugin } from './plugins/excalidraw/excalidrawPlugin.ts'
import { FolderOverviewPlugin } from './plugins/folder-overview/folderOverviewPlugin.ts'
import { GlobalGraphPlugin } from './plugins/global-graph/globalGraphPlugin.ts'
import { PluginManager } from './plugins/plugins.ts'
import { RecentFilesPlugin } from './plugins/recent-files/recentFiles.ts'
import {
  type DeviceSettings,
  readDeviceSettings,
  writeDeviceSettings,
} from './settings/deviceSettings.ts'
import { openSettingsModal, SettingsRegistry } from './settings/index.ts'
import {
  DEFAULT_VAULT_SETTINGS,
  readVaultSettings,
  type VaultSettings,
  writeVaultSettings,
} from './settings/vaultSettings.ts'
import { applyAppearance, readAppearance } from './theme.ts'
import { OpfsVault } from './vault/adapters/opfs.ts'
import { VaultArchiveStore } from './vault/archive/VaultArchiveStore.ts'
import { type PluginDataStore, VaultConfigStore } from './vault/config.ts'
import { normalizeIndexExcludePatterns } from './vault/index/filters.ts'
import { VaultIndex } from './vault/index/VaultIndex.ts'
import {
  type CachedVaultIndexEntry,
  isCachedVaultIndexEntry,
} from './vault/index/VaultIndexCache.ts'
import type { Vault } from './vault/vault.ts'
import { mountWorkspace } from './workspace/layout.ts'
import type { WorkspaceLeaf } from './workspace/runtime.ts'
import {
  createWorkspace,
  type FileOpenTarget,
  Workspace,
} from './workspace/workspace.ts'

export type AppEvents = {
  'vault-switch-request': (kind: 'local' | 'opfs') => void
}

interface CnoteDatabaseSchema {
  path: CachedVaultIndexEntry
  metadata: CachedContentMetadata
}

const FILE_POLL_INTERVAL = 5 * 60_000
const FILE_OBSERVER_VERIFY_INTERVAL = 30 * 60_000

// 单个 Vault 的运行 Session：连接 Vault、Workspace、索引、metadata 与插件。
export class App extends Events<AppEvents> {
  readonly dragManager: DragManager
  private readonly container: HTMLElement | null
  private readonly vaultInstance: Vault
  private databaseArchiveInstance: DatabaseArchive | null = null
  private databaseExportPromise: Promise<void> | null = null
  private workspaceInstance: Workspace | null = null
  private metadataCacheInstance: MetadataCache | null = null
  private vaultIndexInstance: VaultIndex | null = null
  private fileManagerInstance: FileManager | null = null
  private pluginData: PluginDataStore | null = null
  private pluginManager: PluginManager | null = null
  private config: VaultConfigStore | null = null
  private pluginApis = new Map<string, unknown>()
  private commandManager: CommandManager | null = null
  private settingsRegistry: SettingsRegistry | null = null
  private unmountWorkspace: (() => void) | null = null
  private deviceSettings: DeviceSettings = readDeviceSettings()
  private vaultSettings: VaultSettings = {
    indexExcludePatterns: [...DEFAULT_VAULT_SETTINGS.indexExcludePatterns],
  }
  private fileMaintenanceTimer: ReturnType<typeof setInterval> | null = null
  private fileMaintenancePromise: Promise<void> | null = null
  private lastFileMaintenanceAt = 0
  private stopVaultWatching: (() => void) | null = null
  private sessionDisposers: Array<() => void> = []
  private closePromise: Promise<void> | null = null
  private readonly handleBeforeUnload = (event: BeforeUnloadEvent) => {
    if (!this.hasUnsavedChanges()) return
    event.preventDefault()
    event.returnValue = ''
  }
  private readonly handlePageHide = () => {
    void this.flushSessionState()
  }
  private readonly handleVisibilityChange = () => {
    if (
      document.visibilityState === 'visible' &&
      !this.stopVaultWatching &&
      Date.now() - this.lastFileMaintenanceAt >= 60_000
    )
      void this.runFileMaintenancePass()
  }

  constructor(container: HTMLElement, vault: Vault)
  constructor(
    workspace: Workspace,
    vault: Vault,
    pluginData?: PluginDataStore | null,
  )
  constructor(
    target: HTMLElement | Workspace,
    vault: Vault,
    pluginData: PluginDataStore | null = null,
  ) {
    super()
    this.vaultInstance = vault
    if (target instanceof Workspace) {
      this.container = null
      this.dragManager = new DragManager(null)
      this.createSessionRuntime(target, pluginData)
      this.bindVault()
    } else {
      this.container = target
      this.dragManager = new DragManager(target.ownerDocument)
      window.addEventListener('beforeunload', this.handleBeforeUnload)
      window.addEventListener('pagehide', this.handlePageHide)
      document.addEventListener('visibilitychange', this.handleVisibilityChange)
    }
  }

  get workspace(): Workspace {
    return this.requireSession(this.workspaceInstance, 'workspace')
  }

  get metadataCache(): MetadataCache {
    return this.requireSession(this.metadataCacheInstance, 'metadata cache')
  }

  /** Local or OPFS Vault exposed directly to views and plugins. */
  get vault(): Vault {
    return this.vaultInstance
  }

  get databaseArchive(): DatabaseArchive {
    return this.requireSession(this.databaseArchiveInstance, 'database archive')
  }

  get vaultIndex(): VaultIndex {
    return this.requireSession(this.vaultIndexInstance, 'vault index')
  }

  get fileManager(): FileManager {
    return this.requireSession(this.fileManagerInstance, 'file manager')
  }

  get commands(): CommandManager {
    return this.requireSession(this.commandManager, 'command manager')
  }

  get settings(): SettingsRegistry {
    return this.requireSession(this.settingsRegistry, 'settings registry')
  }

  async start(): Promise<void> {
    if (!this.container) throw new Error('测试模式 App 不支持 start()')

    // 1. 在创建 UI 前加载 .cnote，使主题、工作区和插件状态同步可用。
    const config = new VaultConfigStore(this.vault)
    await config.initialize()
    this.vaultSettings = readVaultSettings(config)
    applyAppearance(readAppearance(config))

    // 2. 创建并绑定本次 Vault 独占的运行时服务。
    this.container.innerHTML = ''
    const workspace = createWorkspace(config)
    workspace.setStatusBar('left', 'cnote workspace')
    this.createSessionRuntime(workspace, config)
    this.config = config
    await this.databaseArchive.initialize()
    this.bindVault()

    // 3. 插件加载完成后再挂载工作区，避免用户看到半初始化界面。
    const manager = new PluginManager(
      this,
      config,
      [
        RecentFilesPlugin,
        CalendarPlugin,
        GlobalGraphPlugin,
        FolderOverviewPlugin,
      ],
      [
        MarkdownEditorPlugin,
        BasesPlugin,
        BacklinksPlugin,
        FileExplorerPlugin,
        ImageViewerPlugin,
        PdfViewerPlugin,
        SearchPlugin,
        TagsPlugin,
        ExcalidrawPlugin,
        TemplatesPlugin,
        DailyNotesPlugin,
        ...(this.vault instanceof OpfsVault ? [SyncPlugin] : []),
      ],
    )
    this.pluginManager = manager
    const openSettings = () =>
      openSettingsModal(
        this.container!,
        manager,
        config,
        this.commands,
        this.settings,
        this,
        this,
      )
    workspace.addRibbonAction({
      id: 'settings',
      title: '设置',
      icon: Settings,
      position: 'bottom',
      onClick: openSettings,
    })
    this.commands.addCommand({
      id: 'app:open-settings',
      name: '打开设置',
      hotkeys: [{ modifiers: ['Mod'], key: ',' }],
      callback: openSettings,
    })
    await manager.loadInitial()
    this.unmountWorkspace = mountWorkspace(
      workspace,
      this.container,
      this.dragManager,
    )
    workspace.markLayoutReady()

    // 4. UI 可交互后启动设备侧的持续索引维护。
    this.restartFileMaintenance()
  }

  readPluginData(id: string): Promise<unknown | null> {
    return this.pluginData
      ? this.pluginData.readPluginData(id)
      : Promise.resolve(null)
  }

  writePluginData(id: string, data: unknown): Promise<void> {
    return this.pluginData
      ? this.pluginData.writePluginData(id, data)
      : Promise.resolve()
  }

  registerPluginApi<T>(id: string, api: T): () => void {
    if (this.pluginApis.has(id))
      throw new Error(`Plugin API "${id}" already registered`)
    this.pluginApis.set(id, api)
    return () => {
      if (this.pluginApis.get(id) === api) this.pluginApis.delete(id)
    }
  }

  getPluginApi<T>(id: string): T | null {
    return (this.pluginApis.get(id) as T | undefined) ?? null
  }

  registerFileViewType(extension: string, viewType: string): () => void {
    return this.workspace.registerFileViewType(extension, viewType)
  }

  requestVaultSwitch(kind: 'local' | 'opfs'): void {
    this.trigger('vault-switch-request', kind)
  }

  isBackgroundFileScanningEnabled(): boolean {
    return this.deviceSettings.backgroundFileScanning
  }

  setBackgroundFileScanning(enabled: boolean): void {
    if (this.deviceSettings.backgroundFileScanning === enabled) return
    this.deviceSettings = {
      ...this.deviceSettings,
      backgroundFileScanning: enabled,
    }
    writeDeviceSettings(this.deviceSettings)
    this.vaultIndexInstance?.setBackgroundScanning(enabled)
    if (!enabled) this.metadataCacheInstance?.cancelRebuild()
    this.restartFileMaintenance()
  }

  getIndexExcludePatterns(): readonly string[] {
    return [...this.vaultSettings.indexExcludePatterns]
  }

  setIndexExcludePatterns(patterns: readonly string[]): void {
    const normalized = normalizeIndexExcludePatterns(patterns)
    if (
      normalized.length === this.vaultSettings.indexExcludePatterns.length &&
      normalized.every(
        (pattern, index) =>
          pattern === this.vaultSettings.indexExcludePatterns[index],
      )
    )
      return
    this.vaultSettings = {
      indexExcludePatterns: normalized,
    }
    if (this.config) writeVaultSettings(this.config, this.vaultSettings)
    const index = this.vaultIndexInstance
    const metadata = this.metadataCacheInstance
    if (!index || !metadata) return
    index.setExcludePatterns(normalized)
    void index
      .whenSettled()
      .then(() => metadata.rebuild())
      .catch((error) => {
        console.error('Applying index exclude patterns failed:', error)
      })
  }

  exportDatabase(): Promise<void> {
    if (this.databaseExportPromise) return this.databaseExportPromise
    const pending = this.databaseArchive
      .exportDatabase()
      .then(({ generation }) => {
        new Notice(`数据库已导出到 .cnote（第 ${generation} 代）`)
      })
      .catch((error) => {
        const detail = error instanceof Error ? error.message : String(error)
        console.error('Database export failed:', error)
        new Notice(`数据库导出失败：${detail}`)
      })
      .finally(() => {
        if (this.databaseExportPromise === pending)
          this.databaseExportPromise = null
      })
    this.databaseExportPromise = pending
    return pending
  }

  isDefaultBacklinksAtBottomEnabled(): boolean {
    return this.deviceSettings.showBacklinksAtBottom
  }

  setDefaultBacklinksAtBottom(enabled: boolean): void {
    if (this.deviceSettings.showBacklinksAtBottom === enabled) return
    this.deviceSettings = {
      ...this.deviceSettings,
      showBacklinksAtBottom: enabled,
    }
    writeDeviceSettings(this.deviceSettings)
  }

  isDefaultSameTagFilesAtBottomEnabled(): boolean {
    return this.deviceSettings.showSameTagFilesAtBottom
  }

  setDefaultSameTagFilesAtBottom(enabled: boolean): void {
    if (this.deviceSettings.showSameTagFilesAtBottom === enabled) return
    this.deviceSettings = {
      ...this.deviceSettings,
      showSameTagFilesAtBottom: enabled,
    }
    writeDeviceSettings(this.deviceSettings)
  }

  close(): Promise<void> {
    this.closePromise ??= this.closeSession()
    return this.closePromise
  }

  dispose(): void {
    void this.close()
  }

  /** 文件路径打开门面；具体 Leaf 选择和页面导航统一交给 Workspace。 */
  openFile(
    path: string,
    target: FileOpenTarget = false,
  ): Promise<WorkspaceLeaf> {
    return this.workspace.openFile(path, target)
  }

  /** 单例视图 tab 的去重打开（设置页等） */
  openViewTab(type: string, title: string): void {
    const existing = this.workspace
      .listLeaves()
      .find((leaf) => leaf.view.type === type)
    if (existing) {
      this.workspace.setActiveLeaf(existing.id)
      return
    }
    this.workspace.createLeaf({ type, title, state: null })
  }

  private createSessionRuntime(
    workspace: Workspace,
    pluginData: PluginDataStore | null,
  ): void {
    workspace.attachApp(this)
    this.workspaceInstance = workspace
    this.pluginData = pluginData
    this.vaultIndexInstance = new VaultIndex()
    this.vaultIndexInstance.setExcludePatterns(
      this.vaultSettings.indexExcludePatterns,
    )
    this.vaultIndexInstance.setBackgroundScanning(
      this.deviceSettings.backgroundFileScanning,
    )
    this.metadataCacheInstance = new MetadataCache(this.vaultIndexInstance)
    const database = new MapDatabase<CnoteDatabaseSchema>(
      this.vault.cacheKey,
      {
        path: {
          validate: (key, value): value is CachedVaultIndexEntry =>
            isCachedVaultIndexEntry(value) && value.path === key,
        },
        metadata: {
          validate: (key, value): value is CachedContentMetadata =>
            isCachedContentMetadata(value) && value.contentHash === key,
        },
      },
    )
    this.databaseArchiveInstance = new DatabaseArchive(
      new VaultArchiveStore(this.vault),
      database,
    )
    workspace.addRibbonAction({
      id: 'export-database',
      title: '导出数据库到 .cnote',
      icon: Download,
      position: 'bottom',
      onClick: () => void this.exportDatabase(),
    })
    this.fileManagerInstance = new FileManager(
      workspace,
      this.vaultIndexInstance,
    )
    this.commandManager = new CommandManager()
    this.settingsRegistry = new SettingsRegistry()
    this.commands.addCommand({
      id: 'workspace:close-active-leaf',
      name: '关闭当前标签页',
      // Ctrl/Cmd+W 是浏览器保留快捷键，网页无法可靠拦截。
      hotkeys: [{ modifiers: ['Alt'], key: 'w' }],
      checkCallback: (checking) => {
        const leaf = workspace.activeLeaf
        if (!leaf) return false
        if (!checking) leaf.detach()
        return true
      },
    })
    this.commands.addCommand({
      id: 'workspace:save-active-view',
      name: '保存当前文件',
      hotkeys: [{ modifiers: ['Mod'], key: 's' }],
      checkCallback: (checking) => {
        const view = workspace.activeLeaf?.getView() ?? null
        if (!(view instanceof EditableFileView)) return false
        if (!checking) void view.save()
        return true
      },
    })
    this.sessionDisposers.push(
      workspace.on('active-leaf-change', (leaf) => {
        const path = filePathFromState(leaf?.getViewState()?.state)
        if (path) void this.refreshOpenedFile(path)
      }),
    )
  }

  private bindVault(): void {
    this.vaultIndex.setVault(this.vault)
    this.vault.attachIndex(this.vaultIndex)
    this.metadataCache.setVault(this.vault)
    this.fileManager.setVault(this.vault)
    this.stopVaultWatching?.()
    this.stopVaultWatching = this.vault.startWatching()
  }

  private async closeSession(): Promise<void> {
    if (this.container) {
      window.removeEventListener('beforeunload', this.handleBeforeUnload)
      window.removeEventListener('pagehide', this.handlePageHide)
      document.removeEventListener(
        'visibilitychange',
        this.handleVisibilityChange,
      )
    }
    this.stopFileMaintenance()
    const views = this.workspaceInstance?.listViewInstances() ?? []
    await Promise.all(
      views
        .filter(
          (view): view is EditableFileView => view instanceof EditableFileView,
        )
        .map((view) => view.save()),
    )
    await this.flushSessionState()
    this.pluginManager?.disposeAll()
    this.pluginManager = null
    this.config = null
    this.disposeSessionRuntime()
    this.dragManager.dispose()
  }

  private disposeSessionRuntime(): void {
    this.stopVaultWatching?.()
    this.stopVaultWatching = null
    this.sessionDisposers.splice(0).forEach((dispose) => dispose())
    this.unmountWorkspace?.()
    this.unmountWorkspace = null
    this.fileManagerInstance?.dispose()
    this.metadataCacheInstance?.dispose()
    this.vault.detachIndex()
    this.vaultIndexInstance?.dispose()
    this.commandManager?.dispose()
    this.settingsRegistry?.dispose()
    this.workspaceInstance = null
    this.fileManagerInstance = null
    this.metadataCacheInstance = null
    this.vaultIndexInstance = null
    this.databaseArchiveInstance = null
    this.commandManager = null
    this.settingsRegistry = null
    this.pluginData = null
    this.pluginApis.clear()
  }

  private restartFileMaintenance(): void {
    this.stopFileMaintenance()
    if (!this.vaultIndexInstance || !this.metadataCacheInstance) return
    void this.runFileMaintenancePass()
    this.fileMaintenanceTimer = setInterval(
      () => void this.runFileMaintenancePass(),
      this.stopVaultWatching
        ? FILE_OBSERVER_VERIFY_INTERVAL
        : FILE_POLL_INTERVAL,
    )
    const timer = this.fileMaintenanceTimer as unknown as {
      unref?: () => void
    }
    timer.unref?.()
  }

  private stopFileMaintenance(): void {
    if (this.fileMaintenanceTimer !== null)
      clearInterval(this.fileMaintenanceTimer)
    this.fileMaintenanceTimer = null
    this.fileMaintenancePromise = null
  }

  private runFileMaintenancePass(): Promise<void> {
    if (this.fileMaintenancePromise) return this.fileMaintenancePromise
    const index = this.vaultIndexInstance
    const metadata = this.metadataCacheInstance
    if (!index || !metadata) return Promise.resolve()
    this.lastFileMaintenanceAt = Date.now()
    const scan = (async () => {
      if (this.deviceSettings.backgroundFileScanning) {
        await index.rebuild()
        if (!this.deviceSettings.backgroundFileScanning) return
        await metadata.rebuild()
        return
      }
      const path = filePathFromState(
        this.workspaceInstance?.activeLeaf?.getViewState()?.state,
      )
      if (path) await metadata.refreshFile(path)
    })().catch((error) => {
      console.error('File maintenance failed:', error)
    })
    this.fileMaintenancePromise = scan
    void scan.finally(() => {
      if (this.fileMaintenancePromise === scan)
        this.fileMaintenancePromise = null
    })
    return scan
  }

  private async refreshOpenedFile(path: string): Promise<void> {
    const metadata = this.metadataCacheInstance
    if (!metadata) return
    await metadata.refreshFile(path).catch((error) => {
      console.error(`Current file refresh failed: ${path}`, error)
    })
  }

  private hasUnsavedChanges(): boolean {
    return (
      this.workspaceInstance
        ?.listViewInstances()
        .some((view) => view instanceof EditableFileView && view.isDirty()) ??
      false
    )
  }

  private async flushSessionState(): Promise<void> {
    await Promise.allSettled([
      this.config?.flush() ?? Promise.resolve(),
      this.vaultIndexInstance?.flush() ?? Promise.resolve(),
      this.metadataCacheInstance?.flush() ?? Promise.resolve(),
    ])
    await this.databaseArchiveInstance?.exportDatabase().catch((error) => {
      console.error('Index archive export failed:', error)
    })
  }

  private requireSession<T>(value: T | null, name: string): T {
    if (!value) throw new Error(`App 尚未打开 Vault，无法访问 ${name}`)
    return value
  }
}

function filePathFromState(state: unknown): string | null {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return null
  const path = (state as { path?: unknown }).path
  return typeof path === 'string' && path !== '' ? path : null
}
