import type { WikiLinkPathFormat } from './metadata/wikiLinkPath.ts'
import { Download, Settings } from 'lucide'
import { CommandManager } from './commands.ts'
import { EditableFileView } from './components/FileView.ts'
import { Notice } from './components/Notice.ts'
import { watchIndexingNotice } from './components/IndexingNotice.ts'
import { openCommandPalette } from './components/CommandPalette.ts'
import { DragManager } from './drag/DragManager.ts'
import { Events } from './events.ts'
import { FileManager } from './fileManager.ts'
import { MetadataCache } from './metadata/metadataCache.ts'
import { PluginManager, type PluginClass } from './plugins/plugins.ts'
import { PluginRegistry, type PluginRegistrationOptions } from './plugins/pluginRegistry.ts'
import {
  type DeviceSettings,
  readDeviceSettings,
  writeDeviceSettings,
} from './settings/deviceSettings.ts'
import { openSettingsModal, SettingsRegistry } from './settings/index.ts'
import { askRenameLinks } from './components/RenameLinksModal.ts'
import { normalizeDateIgnoredFolders } from './settings/managedDates.ts'
import {
  DEFAULT_VAULT_SETTINGS,
  normalizeMetadataCachePath,
  readVaultSettings,
  type VaultSettings,
  writeVaultSettings,
} from './settings/vaultSettings.ts'
import {
  applyAppearance,
  readAppearance,
  setBackgroundImage,
  type AppearanceConfig,
} from './theme.ts'
import { OpfsVault } from './vault/adapters/opfs.ts'
import { VaultAdapter } from './vault/adapters/VaultAdapter.ts'
import {
  normalizeFileExcludePatterns,
  type PluginDataStore,
  VaultConfigStore,
} from './vault/config.ts'
import { Vault } from './vault/vault.ts'
import { mountWorkspace } from './workspace/layout.ts'
import {
  createWorkspace,
  Workspace,
} from './workspace/workspace.ts'

export type AppEvents = {
  'editor-highlight-change': () => void
  'plugin-api-change': (id: string, available: boolean) => void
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
const BACKGROUND_IMAGE_DIR = '.cnote/backgrounds'

export interface BackgroundImageEntry {
  name: string
  path: string
}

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
  private readonly pluginRegistry = new PluginRegistry()
  private pluginRegistrationClosed = false
  private configStore: VaultConfigStore | null = null
  private pluginApis = new Map<string, unknown>()
  private unmountWorkspace: (() => void) | null = null
  private deviceSettings: DeviceSettings = readDeviceSettings()
  config: VaultSettings = {
    linkPathFormat: 'short',
    paragraphIndentSize: 4,
    pasteLinkTitle: true,
    chineseBracketConversion: true,
    textHighlight: true,
    updateLinksOnRename: true,
    dateIgnoredFolders: [],
    fileExcludePatterns: [...DEFAULT_VAULT_SETTINGS.fileExcludePatterns],
    metadataCachePath: DEFAULT_VAULT_SETTINGS.metadataCachePath,
  }
  private fileMaintenanceTimer: ReturnType<typeof setInterval> | null = null
  private fileMaintenanceRun: Promise<void> | null = null
  private lastFileMaintenanceAt = 0
  private backgroundImages: BackgroundImageEntry[] = []
  private backgroundImageUrl: string | null = null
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
    this.pluginRegistrationClosed = true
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
      this.fileManager.setVault(this.vault, this.metadataCache)
      this.stopVaultWatching = this.vault.startWatching()
      void this.metadataCache.rebuild()
      return
    }
    if (!this.container) throw new Error('App.start() 需要挂载容器')

    // 1. Vault 先完整加载 .cnote 配置；此时不创建 MetadataCache、Workspace 或插件。
    const config = new VaultConfigStore(this.vault)
    await config.initialize()
    this.config = readVaultSettings(config)
    const appearance = readAppearance(config)
    await this.loadBackgroundImages()
    await this.applyVaultAppearance(appearance)

    this.vault.setExcludePatterns(this.config.fileExcludePatterns)
    this.vault.setBackgroundScanning(this.deviceSettings.backgroundFileScanning)
    await this.vault.initialize()

    // 2. 创建 MetadataCache；服务内部自动恢复本地缓存归档。
    this.metadataCache = await MetadataCache.create(this.vault, {
      archivePath: this.config.metadataCachePath,
    })
    this.disposers.push(this.metadataCache.on('export-status', message => { new Notice(message) }))
    this.disposers.push(watchIndexingNotice(() => this.metadataCache.getIndexingStatus()))

    // 3. 创建并绑定本次 Vault 独占的 Workspace 服务。
    this.container.innerHTML = ''
    const workspace = createWorkspace(config)
    workspace.setStatusBar('left', 'cnote workspace')
    this.createWorkspaceServices(workspace, config)
    this.configStore = config
    this.fileManager.setVault(this.vault, this.metadataCache)
    this.stopVaultWatching = this.vault.startWatching()

    // 4. 插件加载完成后再挂载工作区，避免用户看到半初始化界面。
    const manager = this.createPluginManager(config)
    this.pluginManager = manager
    // Start independently of plugin activation: a plugin may await whenReady().
    // This first scan also runs when periodic background scanning is disabled.
    void this.metadataCache.rebuild()
    await manager.refreshExternal()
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

  /** Plugin entry points register definitions before start; onload registers runtime features. */
  registerPlugin(plugin: PluginClass, options: PluginRegistrationOptions = {}): void {
    if (this.pluginRegistrationClosed)
      throw new Error('请在 App.start() 之前注册插件')
    this.pluginRegistry.register(plugin, options)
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
    this.trigger('plugin-api-change', id, true)
    return () => {
      if (this.pluginApis.get(id) === api) {
        this.pluginApis.delete(id)
        this.trigger('plugin-api-change', id, false)
      }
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

  getDateIgnoredFolders(): readonly string[] {
    return [...this.config.dateIgnoredFolders]
  }

  isTextHighlightEnabled(): boolean { return this.config.textHighlight }

  getParagraphIndentSize(): 0 | 2 | 4 { return this.config.paragraphIndentSize }

  setParagraphIndentSize(size: 0 | 2 | 4): void {
    this.config = { ...this.config, paragraphIndentSize: size }
    if (this.configStore) writeVaultSettings(this.configStore, this.config)
  }

  isPasteLinkTitleEnabled(): boolean { return this.config.pasteLinkTitle }

  setPasteLinkTitle(enabled: boolean): void {
    this.config = { ...this.config, pasteLinkTitle: enabled }
    if (this.configStore) writeVaultSettings(this.configStore, this.config)
  }

  isChineseBracketConversionEnabled(): boolean { return this.config.chineseBracketConversion }

  setChineseBracketConversion(enabled: boolean): void {
    this.config = { ...this.config, chineseBracketConversion: enabled }
    if (this.configStore) writeVaultSettings(this.configStore, this.config)
  }

  setTextHighlight(enabled: boolean): void {
    if (this.config.textHighlight === enabled) return
    this.config = { ...this.config, textHighlight: enabled }
    if (this.configStore) writeVaultSettings(this.configStore, this.config)
    this.trigger('editor-highlight-change')
  }

  getLinkPathFormat(): WikiLinkPathFormat { return this.config.linkPathFormat }

  setLinkPathFormat(format: WikiLinkPathFormat): void {
    this.config = { ...this.config, linkPathFormat: format }
    if (this.configStore) writeVaultSettings(this.configStore, this.config)
  }

  isUpdateLinksOnRenameEnabled(): boolean {
    return this.config.updateLinksOnRename
  }

  setUpdateLinksOnRename(enabled: boolean): void {
    this.config = { ...this.config, updateLinksOnRename: enabled }
    if (this.configStore) writeVaultSettings(this.configStore, this.config)
  }

  getFolderSuggestionSource(): Vault {
    return this.vault
  }

  setDateIgnoredFolders(folders: readonly string[]): void {
    this.config = { ...this.config, dateIgnoredFolders: normalizeDateIgnoredFolders(folders) }
    if (this.configStore) writeVaultSettings(this.configStore, this.config)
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

  getBackgroundImages(): readonly BackgroundImageEntry[] {
    return this.backgroundImages
  }

  getBackgroundImageUrl(): string | null {
    return this.backgroundImageUrl
  }

  async importBackgroundImage(file: File): Promise<void> {
    if (!this.configStore) throw new Error('App 尚未加载 Vault 配置')
    if (!(await this.vault.stat(BACKGROUND_IMAGE_DIR)))
      await this.vault.mkdir(BACKGROUND_IMAGE_DIR)
    const name = await this.uniqueBackgroundImageName(file.name)
    const path = `${BACKGROUND_IMAGE_DIR}/${name}`
    await this.vault.writeBinary(
      path,
      new Uint8Array(await file.arrayBuffer()),
    )
    this.backgroundImages = [...this.backgroundImages, { name, path }].sort(
      (left, right) => left.name.localeCompare(right.name, 'zh-CN'),
    )
    await this.selectBackgroundImage(path)
  }

  async selectBackgroundImage(path: string | null): Promise<void> {
    if (!this.configStore) throw new Error('App 尚未加载 Vault 配置')
    if (path === null) {
      this.releaseBackgroundImageUrl()
      setBackgroundImage(this.configStore, null, null, null)
      return
    }
    const entry = this.backgroundImages.find((image) => image.path === path)
    if (!entry) throw new Error('背景图片不存在')
    const nextUrl = await this.createBackgroundImageUrl(path)
    const previousUrl = this.backgroundImageUrl
    this.backgroundImageUrl = nextUrl
    setBackgroundImage(this.configStore, entry.path, entry.name, nextUrl)
    if (previousUrl) URL.revokeObjectURL(previousUrl)
  }

  close(): Promise<void> {
    this.closePromise ??= this.closeApp().catch(error => {
      this.closePromise = null
      throw error
    })
    return this.closePromise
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
    this.fileManager = new FileManager(workspace, () => this.isUpdateLinksOnRenameEnabled(), askRenameLinks, () => this.getLinkPathFormat())
    this.commands = new CommandManager()
    this.settings = new SettingsRegistry()
    this.pluginData = pluginData

    this.commands.addCommand({
      id: 'app:open-command-palette',
      name: '打开命令面板',
      hotkeys: [{ modifiers: ['Mod'], key: 'p' }],
      callback: () => {
        if (this.container) openCommandPalette(this.container, this.commands)
      },
    })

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
      id: 'app:save-active-view',
      name: '保存当前文件与工作区',
      hotkeys: [{ modifiers: ['Mod'], key: 's' }],
      callback: async () => {
        const view = workspace.getActiveViewOfType(EditableFileView)
        if (view) {
          try {
            await view.save()
          } catch (error) {
            console.error('Active file save failed:', error)
          }
        }
        try {
          await workspace.save()
        } catch (error) {
          console.error('Workspace save failed:', error)
        }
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
    const { plugins, corePlugins } = this.pluginRegistry.forCondition(this.startCondition)
    const manager = new PluginManager(
      this,
      config,
      plugins,
      corePlugins,
    )
    const openSettings = () =>
      openSettingsModal(
        container,
        manager,
        config,
        this.commands,
        this.settings,
        this,
        {
          exportCache: () => this.metadataCache.exportCache(),
          getLinkPathFormat: () => this.getLinkPathFormat(),
          setLinkPathFormat: format => this.setLinkPathFormat(format),
          isUpdateLinksOnRenameEnabled: () => this.isUpdateLinksOnRenameEnabled(),
          setUpdateLinksOnRename: enabled => this.setUpdateLinksOnRename(enabled),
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
      if (document.visibilityState === 'hidden') {
        void this.flushAppState()
        return
      }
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
    // Vault.initialize() has just produced the canonical fileMap. The first
    // metadata pass can reuse it instead of immediately scanning storage again.
    void this.runFileMaintenance(false)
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

  private runFileMaintenance(refreshVault = true): Promise<void> {
    if (this.fileMaintenanceRun) return this.fileMaintenanceRun
    this.lastFileMaintenanceAt = Date.now()
    const scan = (async () => {
      if (this.deviceSettings.backgroundFileScanning) {
        if (refreshVault) await this.vault.rebuild()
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
    const views = this.workspace?.listViewInstances() ?? []
    await Promise.all(
      views
        .filter(
          (view): view is EditableFileView => view instanceof EditableFileView,
        )
        .map((view) => view.prepareClose()),
    )
    await this.flushAppState()
    await this.pluginManager?.disposeAll()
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
    for (const dispose of this.disposers.splice(0).reverse()) {
      try { dispose() } catch (error) { console.error('App subscription cleanup failed:', error) }
    }
    this.unmountWorkspace?.()
    this.unmountWorkspace = null
    if (this.workspace) {
      this.fileManager?.dispose()
      this.commands?.dispose()
      this.settings?.dispose()
    }
    this.metadataCache?.dispose()
    this.vault?.dispose()
    this.releaseBackgroundImageUrl()
    this.backgroundImages = []
    this.pluginData = null
    this.pluginApis.clear()
  }

  private async flushAppState(): Promise<void> {
    const workspaceSave = this.workspace
      ? this.workspace.save()
      : this.configStore?.flush() ?? Promise.resolve()
    const metadataSave = this.metadataCache
      ? this.metadataCache.save().catch((error) => {
          console.error('Metadata cache export failed:', error)
        })
      : Promise.resolve()
    await Promise.all([workspaceSave, metadataSave])
    await this.configStore?.flush()
  }

  private async loadBackgroundImages(): Promise<void> {
    try {
      this.backgroundImages = (await this.vault.list(BACKGROUND_IMAGE_DIR))
        .filter(
          (entry) =>
            entry.kind === 'file' && isSupportedBackgroundImage(entry.name),
        )
        .map(({ name, path }) => ({ name, path }))
        .sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'))
    } catch {
      this.backgroundImages = []
    }
  }

  private async applyVaultAppearance(
    appearance: AppearanceConfig,
  ): Promise<void> {
    const selected = appearance.backgroundImagePath
    if (!selected) {
      applyAppearance(appearance, undefined, null)
      return
    }
    try {
      this.backgroundImageUrl = await this.createBackgroundImageUrl(selected)
      applyAppearance(appearance, undefined, this.backgroundImageUrl)
    } catch {
      this.backgroundImageUrl = null
      applyAppearance(appearance, undefined, null)
    }
  }

  private async createBackgroundImageUrl(path: string): Promise<string> {
    const bytes = await this.vault.readBinary(path)
    return URL.createObjectURL(
      new Blob([bytes.slice().buffer], {
        type: backgroundImageMimeType(path),
      }),
    )
  }

  private async uniqueBackgroundImageName(sourceName: string): Promise<string> {
    const safeName = sanitizeBackgroundImageName(sourceName)
    const dot = safeName.lastIndexOf('.')
    const stem = dot > 0 ? safeName.slice(0, dot) : safeName
    const extension = dot > 0 ? safeName.slice(dot) : ''
    let candidate = `${stem}${extension}`
    let suffix = 2
    while (await this.vault.stat(`${BACKGROUND_IMAGE_DIR}/${candidate}`)) {
      candidate = `${stem}-${suffix}${extension}`
      suffix += 1
    }
    return candidate
  }

  private releaseBackgroundImageUrl(): void {
    if (this.backgroundImageUrl)
      URL.revokeObjectURL(this.backgroundImageUrl)
    this.backgroundImageUrl = null
  }
}

function sanitizeBackgroundImageName(value: string): string {
  const normalized = value
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/[. ]+$/g, '')
    .slice(0, 160)
  return isSupportedBackgroundImage(normalized)
    ? normalized
    : `background-${Date.now()}.png`
}

function isSupportedBackgroundImage(path: string): boolean {
  return /\.(?:png|jpe?g|webp|gif|svg|avif|bmp)$/i.test(path)
}

function backgroundImageMimeType(path: string): string {
  const extension = path.split('.').pop()?.toLowerCase()
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg'
  if (extension === 'svg') return 'image/svg+xml'
  if (extension === 'avif') return 'image/avif'
  if (extension === 'webp') return 'image/webp'
  if (extension === 'gif') return 'image/gif'
  if (extension === 'bmp') return 'image/bmp'
  return 'image/png'
}
