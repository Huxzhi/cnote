import { Download, Settings } from 'lucide'
import { CommandManager } from './commands.ts'
import { EditableFileView } from './components/FileView.ts'
import { DragManager } from './drag/DragManager.ts'
import { Events } from './events.ts'
import { FileManager } from './fileManager.ts'
import { MetadataCache } from './metadata/metadataCache.ts'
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
  normalizeMetadataCachePath,
  readVaultSettings,
  type VaultSettings,
  writeVaultSettings,
} from './settings/vaultSettings.ts'
import { applyAppearance, readAppearance } from './theme.ts'
import { OpfsVault } from './vault/adapters/opfs.ts'
import { VaultAdapter } from './vault/adapters/VaultAdapter.ts'
import {
  normalizeFileExcludePatterns,
  type PluginDataStore,
  VaultConfigStore,
} from './vault/config.ts'
import { Vault } from './vault/vault.ts'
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

export interface AppStartOptions {
  workspace?: Workspace
  pluginData?: PluginDataStore | null
  condition?: AppStartCondition
}

export type AppStartCondition = 'local' | 'opfs'

const FILE_POLL_INTERVAL = 5 * 60_000
const FILE_OBSERVER_VERIFY_INTERVAL = 30 * 60_000

// 一个 App 永久绑定一个 Vault，并直接持有它的全部运行服务。
export class App extends Events<AppEvents> {
  readonly dragManager: DragManager
  readonly adapter: VaultAdapter
  vault!: Vault
  workspace!: Workspace
  metadataCache!: MetadataCache
  fileManager!: FileManager
  commands!: CommandManager
  settings!: SettingsRegistry
  startCondition!: AppStartCondition
  private readonly container: HTMLElement | null
  private pluginData: PluginDataStore | null = null
  private pluginManager: PluginManager | null = null
  private configStore: VaultConfigStore | null = null
  private pluginApis = new Map<string, unknown>()
  private unmountWorkspace: (() => void) | null = null
  private deviceSettings: DeviceSettings = readDeviceSettings()
  config: VaultSettings = {
    fileExcludePatterns: [...DEFAULT_VAULT_SETTINGS.fileExcludePatterns],
    metadataCachePath: DEFAULT_VAULT_SETTINGS.metadataCachePath,
  }
  private fileMaintenanceTimer: ReturnType<typeof setInterval> | null = null
  private fileMaintenanceRun: Promise<void> | null = null
  private lastFileMaintenanceAt = 0
  private stopBrowserLifecycle: (() => void) | null = null
  private stopVaultWatching: (() => void) | null = null
  private disposers: Array<() => void> = []
  private closePromise: Promise<void> | null = null
  constructor(container: HTMLElement | null, adapter: VaultAdapter) {
    super()
    this.adapter = adapter
    this.container = container
    this.dragManager = new DragManager(container?.ownerDocument ?? null)
  }

  async start(options: AppStartOptions = {}): Promise<void> {
    if (this.workspace) throw new Error('App 已经启动')
    if (!options.workspace && !options.condition)
      throw new Error('App.start() 需要 main 提供启动条件')
    this.startCondition = options.condition ?? 'local'
    if (!options.workspace) {
      const isOpfsVault = this.adapter instanceof OpfsVault
      if (this.startCondition === 'opfs' && !isOpfsVault)
        throw new Error('OPFS 启动条件需要 OpfsVault')
      if (this.startCondition === 'local' && isOpfsVault)
        throw new Error('本地启动条件不能使用 OpfsVault')
    }
    this.vault = new Vault(this.adapter)

    if (options.workspace) {
      this.vault.setExcludePatterns(this.config.fileExcludePatterns)
      this.vault.setBackgroundScanning(
        this.deviceSettings.backgroundFileScanning,
      )
      await this.vault.initialize()
      this.metadataCache = await MetadataCache.create(this.vault, {
        archivePath: this.config.metadataCachePath,
      })
      this.createWorkspaceServices(
        options.workspace,
        options.pluginData ?? null,
      )
      this.fileManager.setVault(this.vault)
      this.stopVaultWatching = this.vault.startWatching()
      return
    }
    if (!this.container) throw new Error('App.start() 需要挂载容器')

    // 1. Vault 先完整加载 .cnote 配置；此时不创建 MetadataCache、Workspace 或插件。
    const config = new VaultConfigStore(this.vault)
    await config.initialize()
    this.config = readVaultSettings(config)
    applyAppearance(readAppearance(config))

    this.vault.setExcludePatterns(this.config.fileExcludePatterns)
    this.vault.setBackgroundScanning(this.deviceSettings.backgroundFileScanning)
    await this.vault.initialize()

    // 2. 创建 MetadataCache；服务内部自动恢复本地缓存归档。
    this.metadataCache = await MetadataCache.create(this.vault, {
      archivePath: this.config.metadataCachePath,
    })

    // 3. 创建并绑定本次 Vault 独占的 Workspace 服务。
    this.container.innerHTML = ''
    const workspace = createWorkspace(config)
    workspace.setStatusBar('left', 'cnote workspace')
    this.createWorkspaceServices(workspace, config)
    this.configStore = config
    this.fileManager.setVault(this.vault)
    this.stopVaultWatching = this.vault.startWatching()

    // 4. 插件加载完成后再挂载工作区，避免用户看到半初始化界面。
    const manager = this.createPluginManager(config)
    this.pluginManager = manager
    await manager.loadInitial()
    this.unmountWorkspace = mountWorkspace(
      workspace,
      this.container,
      this.dragManager,
    )
    workspace.markLayoutReady()

    // 5. UI 可交互后启动设备侧的持续 metadata 维护。
    this.registerBrowserLifecycle()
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
    this.vault?.setBackgroundScanning(enabled)
    if (!enabled) this.metadataCache?.cancelRebuild()
    this.restartFileMaintenance()
  }

  getFileExcludePatterns(): readonly string[] {
    return [...this.config.fileExcludePatterns]
  }

  setFileExcludePatterns(patterns: readonly string[]): void {
    const normalized = normalizeFileExcludePatterns(patterns)
    if (
      normalized.length === this.config.fileExcludePatterns.length &&
      normalized.every(
        (pattern, index) =>
          pattern === this.config.fileExcludePatterns[index],
      )
    )
      return
    this.config = {
      ...this.config,
      fileExcludePatterns: normalized,
    }
    if (this.configStore) writeVaultSettings(this.configStore, this.config)
    if (!this.vault || !this.metadataCache) return
    const vault = this.vault
    const metadata = this.metadataCache
    vault.setExcludePatterns(normalized)
    void vault
      .whenSettled()
      .then(() => metadata.rebuild())
      .catch((error) => {
        console.error('Applying file exclude patterns failed:', error)
      })
  }

  getMetadataCachePath(): string {
    return this.config.metadataCachePath
  }

  /** Updates the Vault setting; the new archive location is used next start. */
  setMetadataCachePath(path: string): string {
    const normalized = normalizeMetadataCachePath(path)
    if (normalized === this.config.metadataCachePath) return normalized
    this.config = { ...this.config, metadataCachePath: normalized }
    if (this.configStore) writeVaultSettings(this.configStore, this.config)
    return normalized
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
    this.closePromise ??= this.closeApp()
    return this.closePromise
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

  private createWorkspaceServices(
    workspace: Workspace,
    pluginData: PluginDataStore | null,
  ): void {
    workspace.attachApp(this)
    this.workspace = workspace
    this.fileManager = new FileManager(workspace)
    this.commands = new CommandManager()
    this.settings = new SettingsRegistry()
    this.pluginData = pluginData

    workspace.addRibbonAction({
      id: 'export-metadata-cache',
      title: '导出 Metadata Cache 到 .cnote',
      icon: Download,
      position: 'bottom',
      onClick: () => void this.metadataCache.exportCache(),
    })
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
    this.disposers.push(
      workspace.on('active-leaf-change', (leaf) => {
        const path = this.filePathFromState(leaf?.getViewState()?.state)
        if (!path) return
        void this.metadataCache.refreshFile(path).catch((error) => {
          console.error(`Current file refresh failed: ${path}`, error)
        })
      }),
    )
  }

  private createPluginManager(config: VaultConfigStore): PluginManager {
    const container = this.container
    if (!container) throw new Error('App.start() 需要挂载容器')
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
        ...(this.startCondition === 'opfs' ? [SyncPlugin] : []),
      ],
    )
    const openSettings = () =>
      openSettingsModal(
        container,
        manager,
        config,
        this.commands,
        this.settings,
        {
          exportCache: () => this.metadataCache.exportCache(),
          isBackgroundFileScanningEnabled: () =>
            this.isBackgroundFileScanningEnabled(),
          setBackgroundFileScanning: (enabled) =>
            this.setBackgroundFileScanning(enabled),
          getFileExcludePatterns: () => this.getFileExcludePatterns(),
          setFileExcludePatterns: (patterns) =>
            this.setFileExcludePatterns(patterns),
          getMetadataCachePath: () => this.getMetadataCachePath(),
          setMetadataCachePath: (path) => this.setMetadataCachePath(path),
        },
        this,
      )
    this.workspace.addRibbonAction({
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
    return manager
  }

  private registerBrowserLifecycle(): void {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      const hasUnsavedChanges = this.workspace
        .listViewInstances()
        .some((view) => view instanceof EditableFileView && view.isDirty())
      if (!hasUnsavedChanges) return
      event.preventDefault()
      event.returnValue = ''
    }
    const handlePageHide = () => {
      void this.flushAppState()
    }
    const handleVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        this.stopVaultWatching === null &&
        Date.now() - this.lastFileMaintenanceAt >= 60_000
      )
        void this.runFileMaintenance()
    }

    window.addEventListener('beforeunload', handleBeforeUnload)
    window.addEventListener('pagehide', handlePageHide)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    this.stopBrowserLifecycle = () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
      window.removeEventListener('pagehide', handlePageHide)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }

  private restartFileMaintenance(): void {
    this.stopFileMaintenance()
    void this.runFileMaintenance()
    this.fileMaintenanceTimer = setInterval(
      () => void this.runFileMaintenance(),
      this.stopVaultWatching !== null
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
    this.fileMaintenanceRun = null
  }

  private runFileMaintenance(): Promise<void> {
    if (this.fileMaintenanceRun) return this.fileMaintenanceRun
    this.lastFileMaintenanceAt = Date.now()
    const scan = (async () => {
      if (this.deviceSettings.backgroundFileScanning) {
        await this.vault.rebuild()
        if (!this.deviceSettings.backgroundFileScanning) return
        await this.metadataCache.rebuild()
        return
      }
      const path = this.filePathFromState(
        this.workspace.activeLeaf?.getViewState()?.state,
      )
      if (path) await this.metadataCache.refreshFile(path)
    })().catch((error) => {
      console.error('File maintenance failed:', error)
    })
    this.fileMaintenanceRun = scan
    void scan.finally(() => {
      if (this.fileMaintenanceRun === scan) this.fileMaintenanceRun = null
    })
    return scan
  }

  private filePathFromState(state: unknown): string | null {
    if (!state || typeof state !== 'object' || Array.isArray(state)) return null
    const path = (state as { path?: unknown }).path
    return typeof path === 'string' && path !== '' ? path : null
  }

  private async closeApp(): Promise<void> {
    this.stopBrowserLifecycle?.()
    this.stopBrowserLifecycle = null
    this.stopFileMaintenance()
    const views = this.workspace?.listViewInstances() ?? []
    await Promise.all(
      views
        .filter(
          (view): view is EditableFileView => view instanceof EditableFileView,
        )
        .map((view) => view.save()),
    )
    await this.flushAppState()
    this.pluginManager?.disposeAll()
    this.pluginManager = null
    this.configStore = null
    this.disposeServices()
    this.dragManager.dispose()
  }

  private disposeServices(): void {
    this.stopBrowserLifecycle?.()
    this.stopBrowserLifecycle = null
    this.stopFileMaintenance()
    this.stopVaultWatching?.()
    this.stopVaultWatching = null
    this.disposers.splice(0).forEach((dispose) => dispose())
    this.unmountWorkspace?.()
    this.unmountWorkspace = null
    if (this.workspace) {
      this.fileManager?.dispose()
      this.commands?.dispose()
      this.settings?.dispose()
    }
    this.metadataCache?.dispose()
    this.vault?.dispose()
    this.pluginData = null
    this.pluginApis.clear()
  }

  private async flushAppState(): Promise<void> {
    await this.configStore?.flush()
    if (!this.metadataCache) return
    await this.metadataCache.save().catch((error) => {
      console.error('Metadata cache export failed:', error)
    })
  }
}
