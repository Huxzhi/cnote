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
import { openSettingsModal, SettingsRegistry } from './settings/index.ts'
import { applyTheme, readAppearance } from './theme.ts'
import { VaultConfigStore, type PluginDataStore } from './vault/config.ts'
import { reopenStoredVault } from './vault/fsAccess.ts'
import { MemoryVault } from './vault/MemoryVault.ts'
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
  private readonly handleBeforeUnload = (event: BeforeUnloadEvent) => {
    if (!this.hasUnsavedChanges()) return
    event.preventDefault()
    event.returnValue = ''
  }
  private readonly handlePageHide = () => {
    void this.flushSession()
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
      this.initializeSession(target, pluginData)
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
      const vault = await reopenStoredVault()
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

    await this.closeVaultSession()
    const config = new VaultConfigStore(vault)
    await config.ensureBaseDirs()
    await config.ensureDefaults()
    await config.load()
    applyTheme(readAppearance(config).theme)

    this.container.innerHTML = ''
    const workspace = createWorkspace(config)
    workspace.setStatusBar('left', 'cnote workspace')
    this.initializeSession(workspace, config)
    this.config = config
    this.setVault(vault)

    const manager = new PluginManager(
      this,
      config,
      [RecentFilesPlugin, CalendarPlugin],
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
      )
    workspace.addRibbonAction({
      id: 'settings',
      title: '设置',
      icon: Settings,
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
    void this.metadataCache.rebuild()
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

  dispose(): void {
    if (this.container) {
      window.removeEventListener('beforeunload', this.handleBeforeUnload)
      window.removeEventListener('pagehide', this.handlePageHide)
    }
    void this.flushSession()
    this.pluginManager?.disposeAll()
    this.pluginManager = null
    this.disposeSession()
  }

  /** 已打开则激活，否则优先复用当前未固定的文件 leaf。 */
  openFile(path: string): void {
    this.fileManager.openFile(path)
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

  private initializeSession(
    workspace: Workspace,
    pluginData: PluginDataStore | null,
  ): void {
    workspace.attachApp(this)
    this.workspaceInstance = workspace
    this.pluginData = pluginData
    this.vaultIndexInstance = new VaultIndex()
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
    })
  }

  private async closeVaultSession(): Promise<void> {
    await this.saveOpenFiles()
    await this.flushSession()
    this.pluginManager?.disposeAll()
    this.pluginManager = null
    this.config = null
    this.disposeSession()
  }

  private disposeSession(): void {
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

  private hasUnsavedChanges(): boolean {
    return (
      this.workspaceInstance
        ?.listViewInstances()
        .some((view) => view instanceof EditableFileView && view.isDirty()) ??
      false
    )
  }

  private async saveOpenFiles(): Promise<void> {
    const views = this.workspaceInstance?.listViewInstances() ?? []
    await Promise.all(
      views
        .filter(
          (view): view is EditableFileView => view instanceof EditableFileView,
        )
        .map((view) => view.save()),
    )
  }

  private async flushSession(): Promise<void> {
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
