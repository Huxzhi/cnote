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
import {
  PluginRegistry,
  type PluginRegistrationOptions,
} from './plugins/pluginRegistry.ts'
import {
  applyDeviceFonts,
  type DeviceSettings,
  readDeviceSettings,
  writeDeviceSettings,
} from './settings/deviceSettings.ts'
import { openSettingsModal, SettingsRegistry } from './settings/index.ts'
import { askRenameLinks } from './components/RenameLinksModal.ts'
import { normalizeDateIgnoredFolders } from './settings/managedDates.ts'
import {
  createDefaultVaultSettings,
  normalizeMetadataCachePath,
  readVaultSettings,
  type VaultSettings,
  writeVaultSettings,
} from './settings/vaultSettings.ts'
import { VaultAppearance } from './settings/vaultAppearance.ts'
import { OpfsVault } from './vault/adapters/opfs.ts'
import { VaultAdapter } from './vault/adapters/VaultAdapter.ts'
import {
  normalizeFileExcludePatterns,
  VaultConfigStore,
} from './vault/config.ts'
import { Vault } from './vault/vault.ts'
import { mountWorkspace } from './workspace/layout.ts'
import { Workspace } from './workspace/workspace.ts'

export type AppEvents = {
  'editor-highlight-change': () => void
  'plugin-api-change': (id: string, available: boolean) => void
  'vault-switch-request': () => void
}

export interface AppStartOptions {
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
  config: VaultSettings = createDefaultVaultSettings()
  deviceSettings: DeviceSettings = readDeviceSettings()
  appearance: VaultAppearance | null = null

  private readonly container: HTMLElement | null
  private deviceSettingsSaveFailed = false
  pluginManager: PluginManager | null = null
  private readonly pluginRegistry = new PluginRegistry()
  private configStore: VaultConfigStore | null = null
  private pluginApis = new Map<string, unknown>()
  private unmountWorkspace: (() => void) | null = null
  private fileMaintenanceTimer: ReturnType<typeof setInterval> | null = null
  private fileMaintenanceRun: Promise<void> | null = null
  private lastFileMaintenanceAt = 0
  private stopBrowserLifecycle: (() => void) | null = null
  private stopVaultWatching: (() => void) | null = null
  private disposers: Array<() => void> = []
  private startup: Promise<void> | null = null
  private closePromise: Promise<void> | null = null

  constructor(container: HTMLElement | null, adapter: VaultAdapter) {
    super()
    this.adapter = adapter
    this.container = container
    this.dragManager = new DragManager(container?.ownerDocument ?? null)
  }

  async start(options: AppStartOptions = {}): Promise<void> {
    if (this.startup || this.closePromise) throw new Error('App 已经启动或关闭')
    const isOpfsVault = this.adapter instanceof OpfsVault
    if (options.condition) {
      if (options.condition === 'opfs' && !isOpfsVault)
        throw new Error('OPFS 启动条件需要 OpfsVault')
      if (options.condition === 'local' && isOpfsVault)
        throw new Error('本地启动条件不能使用 OpfsVault')
      this.startCondition = options.condition
    } else {
      if (this.container)
        throw new Error('App.start() 需要 main 提供启动条件')
      this.startCondition = isOpfsVault ? 'opfs' : 'local'
    }

    this.vault = new Vault(this.adapter)
    this.startup = this.initializeApp()
    await this.startup
  }

  close(): Promise<void> {
    this.closePromise ??= this.closeApp().catch((error) => {
      this.closePromise = null
      throw error
    })
    return this.closePromise
  }

  private async initializeApp(): Promise<void> {
    const config = new VaultConfigStore(this.vault)
    await config.initialize()
    this.configStore = config
    this.config = readVaultSettings(config)
    if (this.container) {
      applyDeviceFonts(this.deviceSettings)
      this.appearance = new VaultAppearance(this.vault, config)
      await this.appearance.initialize()
    }

    await this.initializeVaultIndex()
    const workspace = new Workspace(config)
    workspace.setStatusBar('left', 'cnote workspace')
    this.attachWorkspace(workspace)

    const manager = this.createPluginManager(config, this.container)
    this.pluginManager = manager
    await manager.refreshExternal()
    await manager.loadInitial()

    if (!this.container) return
    this.disposers.push(
      this.metadataCache.on('export-status', (message) => {
        new Notice(message)
      }),
    )
    this.disposers.push(
      watchIndexingNotice(() => this.metadataCache.getIndexingStatus()),
    )
    this.container.replaceChildren()
    this.unmountWorkspace = mountWorkspace(
      workspace,
      this.container,
      this.dragManager,
    )
    workspace.markLayoutReady()

    this.registerBrowserLifecycle()
    this.lastFileMaintenanceAt = Date.now()
    if (!this.deviceSettings.backgroundFileScanning)
      void this.runFileMaintenance(false)
    this.scheduleFileMaintenance()
  }

  private async initializeVaultIndex(): Promise<void> {
    this.vault.setExcludePatterns(this.config.fileExcludePatterns)
    this.vault.setBackgroundScanning(this.deviceSettings.backgroundFileScanning)
    await this.vault.initialize()
    this.metadataCache = await MetadataCache.create(this.vault, {
      archivePath: this.config.metadataCachePath,
    })
  }

  /** Plugin entry points register definitions before start; onload registers runtime features. */
  registerPlugin(
    plugin: PluginClass,
    options: PluginRegistrationOptions = {},
  ): void {
    if (this.startup || this.closePromise)
      throw new Error('请在 App.start() 之前注册插件')
    this.pluginRegistry.register(plugin, options)
  }

  readPluginData(id: string): Promise<unknown | null> {
    return this.configStore
      ? this.configStore.readPluginData(id)
      : Promise.resolve(null)
  }

  writePluginData(id: string, data: unknown): Promise<void> {
    return this.configStore
      ? this.configStore.writePluginData(id, data)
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

  requestVaultSwitch(): void {
    this.trigger('vault-switch-request')
  }

  updateConfig(patch: Partial<VaultSettings>): VaultSettings {
    const previous = this.config
    const next: VaultSettings = {
      ...previous,
      ...patch,
      dateIgnoredFolders:
        patch.dateIgnoredFolders !== undefined
          ? normalizeDateIgnoredFolders(patch.dateIgnoredFolders)
          : previous.dateIgnoredFolders,
      fileExcludePatterns:
        patch.fileExcludePatterns !== undefined
          ? normalizeFileExcludePatterns(patch.fileExcludePatterns)
          : previous.fileExcludePatterns,
      metadataCachePath:
        patch.metadataCachePath !== undefined
          ? normalizeMetadataCachePath(patch.metadataCachePath)
          : previous.metadataCachePath,
    }
    this.config = next
    if (this.configStore) writeVaultSettings(this.configStore, next)
    if (next.textHighlight !== previous.textHighlight)
      this.trigger('editor-highlight-change')

    const excludesChanged =
      next.fileExcludePatterns.length !== previous.fileExcludePatterns.length ||
      next.fileExcludePatterns.some(
        (pattern, index) => pattern !== previous.fileExcludePatterns[index],
      )
    if (excludesChanged && this.vault && this.metadataCache) {
      const vault = this.vault
      const metadata = this.metadataCache
      vault.setExcludePatterns(next.fileExcludePatterns)
      void vault
        .whenSettled()
        .then(() => metadata.rebuild())
        .catch((error) => {
          console.error('Applying file exclude patterns failed:', error)
        })
    }
    return next
  }

  updateDeviceSettings(patch: Partial<DeviceSettings>): DeviceSettings {
    const previous = this.deviceSettings
    const next: DeviceSettings = { ...previous, ...patch }
    this.deviceSettings = next
    const saved = writeDeviceSettings(next)
    // 字体输入会逐字更新，连续写入失败时只提醒一次。
    if (!saved && !this.deviceSettingsSaveFailed && this.container)
      new Notice('无法保存本机设置，当前改动仅在本次打开笔记库期间生效。')
    this.deviceSettingsSaveFailed = !saved
    const fontsChanged = next.interfaceFont !== previous.interfaceFont ||
      next.textFont !== previous.textFont
    if (this.container && fontsChanged) applyDeviceFonts(next)
    if (next.backgroundFileScanning !== previous.backgroundFileScanning) {
      this.vault?.setBackgroundScanning(next.backgroundFileScanning)
      if (!next.backgroundFileScanning) this.metadataCache?.cancelRebuild()
      if (this.workspace) {
        this.stopFileMaintenance()
        void this.runFileMaintenance(false)
        this.scheduleFileMaintenance()
      }
    }
    return next
  }

  private attachWorkspace(workspace: Workspace): void {
    workspace.attachApp(this)
    this.workspace = workspace
    this.fileManager = new FileManager(this.vault, workspace, {
      metadata: this.metadataCache,
      shouldUpdateLinks: () => this.config.updateLinksOnRename,
      askUpdateLinks: askRenameLinks,
      getLinkPathFormat: () => this.config.linkPathFormat,
    })
    this.commands = new CommandManager()
    this.settings = new SettingsRegistry()

    this.registerWorkspaceActions(workspace)
    this.disposers.push(
      workspace.on('active-leaf-change', (leaf) => {
        const path = this.filePathFromState(leaf?.getViewState()?.state)
        if (!path) return
        void this.metadataCache.refreshFile(path).catch((error) => {
          console.error(`Current file refresh failed: ${path}`, error)
        })
      }),
    )
    this.stopVaultWatching = this.vault.startWatching()
    // 插件可以在加载时等待 whenReady()，首次索引必须先发起。
    void this.metadataCache.rebuild()
  }

  private registerWorkspaceActions(workspace: Workspace): void {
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
        if (!checking) leaf.close()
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
  }

  private createPluginManager(
    config: VaultConfigStore,
    container: HTMLElement | null,
  ): PluginManager {
    const { plugins, corePlugins } = this.pluginRegistry.forCondition(
      this.startCondition,
    )
    const manager = new PluginManager(this, config, plugins, corePlugins)
    const openSettings = () => {
      if (container) openSettingsModal(container, this, manager, config)
    }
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

  private scheduleFileMaintenance(): void {
    if (this.fileMaintenanceTimer !== null) return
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
    // 启动失败时也要清理已创建的服务。
    await this.startup?.catch(() => {})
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
    this.configStore?.dispose()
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
      try {
        dispose()
      } catch (error) {
        console.error('App subscription cleanup failed:', error)
      }
    }
    this.unmountWorkspace?.()
    this.unmountWorkspace = null
    if (this.workspace) {
      this.workspace.dispose()
      this.fileManager?.dispose()
      this.commands?.dispose()
      this.settings?.dispose()
    }
    this.metadataCache?.dispose()
    this.vault?.dispose()
    this.appearance?.dispose()
    this.appearance = null
    this.pluginApis.clear()
  }

  private async flushAppState(): Promise<void> {
    const workspaceSave = this.workspace
      ? this.workspace.save()
      : (this.configStore?.flush() ?? Promise.resolve())
    const metadataSave = this.metadataCache
      ? this.metadataCache.save().catch((error) => {
          console.error('Metadata cache export failed:', error)
        })
      : Promise.resolve()
    await Promise.all([workspaceSave, metadataSave])
    await this.configStore?.flush()
  }
}
