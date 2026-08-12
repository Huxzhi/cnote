import { Settings } from 'lucide'
import { CommandManager } from './commands.ts'
import { EditableFileView } from './components/FileView.ts'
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
import { TagsPlugin } from './plugins/core/tags/tags.ts'
import { TemplatesPlugin } from './plugins/core/templates/templates.ts'
import { SyncPlugin } from './plugins/core/sync/syncPlugin.ts'
import { ExcalidrawPlugin } from './plugins/excalidraw/excalidrawPlugin.ts'
import { PluginManager } from './plugins/plugins.ts'
import { RecentFilesPlugin } from './plugins/recent-files/recentFiles.ts'
import { GlobalGraphPlugin } from './plugins/global-graph/globalGraphPlugin.ts'
import { openSettingsModal, SettingsRegistry } from './settings/index.ts'
import {
  readDeviceSettings,
  type DeviceSettings,
  writeDeviceSettings,
} from './settings/deviceSettings.ts'
import { applyAppearance, readAppearance } from './theme.ts'
import { VaultConfigStore, type PluginDataStore } from './vault/config.ts'
import { getLastVaultKind, reopenStoredVault } from './vault/fsAccess.ts'
import { MemoryVault } from './vault/MemoryVault.ts'
import { reopenManagedVault } from './vault/opfs.ts'
import type { Vault } from './vault/vault.ts'
import { VaultIndex } from './vault/VaultIndex.ts'
import { renderVaultGate } from './views/vaultGate.ts'
import {
  createWorkspace,
  mountWorkspace,
  Workspace,
} from './workspace/workspace.ts'

export type AppEvents = {
  'vault-changed': (vault: Vault | null) => void
}

const FILE_MAINTENANCE_INTERVAL = 60_000

// 应用根：管理 Vault session；每次打开/切换 Vault 都重建其下的工作区与插件。
export class App extends Events<AppEvents> {
  private readonly container: HTMLElement | null
  private workspaceInstance: Workspace | null = null
  private metadataCacheInstance: MetadataCache | null = null
  private vaultIndexInstance: VaultIndex | null = null
  private fileManagerInstance: FileManager | null = null
  private vault: Vault | null = null
  private pluginData: PluginDataStore | null = null
  private pluginManager: PluginManager | null = null
  private config: VaultConfigStore | null = null
  private pluginApis = new Map<string, unknown>()
  private commandManager: CommandManager | null = null
  private settingsRegistry: SettingsRegistry | null = null
  private unmountWorkspace: (() => void) | null = null
  private deviceSettings: DeviceSettings = readDeviceSettings()
  private fileMaintenanceTimer: ReturnType<typeof setInterval> | null = null
  private fileMaintenancePromise: Promise<void> | null = null
  private sessionDisposers: Array<() => void> = []
  private readonly handleBeforeUnload = (event: BeforeUnloadEvent) => {
    if (!this.hasUnsavedChanges()) return
    event.preventDefault()
    event.returnValue = ''
  }
  private readonly handlePageHide = () => {
    void this.flushSessionState()
  }

  constructor(container: HTMLElement)
  constructor(workspace: Workspace, pluginData?: PluginDataStore | null)
  constructor(
    target: HTMLElement | Workspace,
    pluginData: PluginDataStore | null = null,
  ) {
    super()
    if (target instanceof Workspace) {
      this.container = null
      this.createSessionRuntime(target, pluginData)
    } else {
      this.container = target
      window.addEventListener('beforeunload', this.handleBeforeUnload)
      window.addEventListener('pagehide', this.handlePageHide)
    }
  }

  get workspace(): Workspace {
    return this.requireSession(this.workspaceInstance, 'workspace')
  }

  get metadataCache(): MetadataCache {
    return this.requireSession(this.metadataCacheInstance, 'metadata cache')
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

    if (new URLSearchParams(location.search).get('vault') === 'memory') {
      await this.openVault(
        new MemoryVault({
          'welcome.md': '# 欢迎\n\n这是内存 vault。',
          'notes/a.md': '# A',
        }),
      )
      return
    }

    try {
      const lastKind = await getLastVaultKind()
      const vault =
        lastKind === 'opfs'
          ? await reopenManagedVault()
          : await reopenStoredVault()
      if (vault) {
        await this.openVault(vault)
        return
      }
    } catch {
      // 没有可静默恢复的 Vault 时显示选择门控。
    }
    renderVaultGate(this.container, (vault) => void this.openVault(vault))
  }

  async openVault(vault: Vault): Promise<void> {
    if (!this.container) {
      this.setVault(vault)
      return
    }

    // 1. 完整关闭旧 Vault，确保编辑内容和设备缓存先落盘。
    await this.closeActiveVault()

    // 2. 在创建 UI 前加载 .cnote，使主题、工作区和插件状态同步可用。
    const config = new VaultConfigStore(vault)
    await config.initialize()
    applyAppearance(readAppearance(config))

    // 3. 创建并绑定本次 Vault 独占的运行时服务。
    this.container.innerHTML = ''
    const workspace = createWorkspace(config)
    workspace.setStatusBar('left', 'cnote workspace')
    this.createSessionRuntime(workspace, config)
    this.config = config
    this.setVault(vault)

    // 4. 插件加载完成后再挂载工作区，避免用户看到半初始化界面。
    const manager = new PluginManager(
      this,
      config,
      [RecentFilesPlugin, CalendarPlugin, GlobalGraphPlugin],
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
        SyncPlugin,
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
    this.unmountWorkspace = mountWorkspace(workspace, this.container)
    workspace.markLayoutReady()

    // 5. UI 可交互后启动设备侧的持续索引维护。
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
    return this.fileManager.registerFileViewType(extension, viewType)
  }

  getVault(): Vault | null {
    return this.vault
  }

  setVault(vault: Vault): void {
    this.vault = vault
    this.vaultIndex.setVault(vault)
    this.metadataCache.setVault(vault)
    this.fileManager.setVault(vault)
    this.trigger('vault-changed', vault)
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

  dispose(): void {
    if (this.container) {
      window.removeEventListener('beforeunload', this.handleBeforeUnload)
      window.removeEventListener('pagehide', this.handlePageHide)
    }
    void this.flushSessionState()
    this.pluginManager?.disposeAll()
    this.pluginManager = null
    this.stopFileMaintenance()
    this.disposeSessionRuntime()
  }

  /** 已打开则激活，否则优先复用当前未固定的文件 leaf。 */
  openFile(path: string): void {
    this.fileManager.openFile(path)
    void this.refreshOpenedFile(path)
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
    this.vaultIndexInstance.setBackgroundScanning(
      this.deviceSettings.backgroundFileScanning,
    )
    this.metadataCacheInstance = new MetadataCache(this.vaultIndexInstance)
    this.fileManagerInstance = new FileManager(workspace)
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
    workspace.setLinkOpener((path, leaf) => {
      this.fileManager.openFile(path, leaf)
      void this.refreshOpenedFile(path)
    })
    this.sessionDisposers.push(
      workspace.on('active-leaf-change', (leaf) => {
        const path = filePathFromState(leaf?.getViewState()?.state)
        if (path) void this.refreshOpenedFile(path)
      }),
    )
  }

  private async closeActiveVault(): Promise<void> {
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
  }

  private disposeSessionRuntime(): void {
    this.sessionDisposers.splice(0).forEach((dispose) => dispose())
    this.unmountWorkspace?.()
    this.unmountWorkspace = null
    this.workspaceInstance?.setLinkOpener(null)
    this.fileManagerInstance?.dispose()
    this.metadataCacheInstance?.dispose()
    this.vaultIndexInstance?.dispose()
    this.commandManager?.dispose()
    this.settingsRegistry?.dispose()
    this.workspaceInstance = null
    this.fileManagerInstance = null
    this.metadataCacheInstance = null
    this.vaultIndexInstance = null
    this.commandManager = null
    this.settingsRegistry = null
    this.pluginData = null
    this.pluginApis.clear()
    this.vault = null
  }

  private restartFileMaintenance(): void {
    this.stopFileMaintenance()
    if (!this.vaultIndexInstance || !this.metadataCacheInstance) return
    void this.runFileMaintenancePass()
    this.fileMaintenanceTimer = setInterval(
      () => void this.runFileMaintenancePass(),
      FILE_MAINTENANCE_INTERVAL,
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
    const vault = this.vault
    if (!index || !metadata || !vault) return Promise.resolve()
    const scan = (async () => {
      if (this.deviceSettings.backgroundFileScanning) {
        await index.rebuild()
        if (
          vault !== this.vault ||
          !this.deviceSettings.backgroundFileScanning
        ) return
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
    if (!metadata || !this.vault) return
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
