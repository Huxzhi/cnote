import { RefreshCw } from 'lucide'
import { Notice } from '../../../components/Notice.ts'
import { Events } from '../../../events.ts'
import {
  PluginSettingTab,
  Setting,
  SettingNotice,
} from '../../../settings/index.ts'
import { Plugin } from '../../plugins.ts'
import { OpfsVault } from '../../../vault/adapters/opfs.ts'
import { SyncDownloadService, type SyncDownloadResult } from './pullService.ts'
import { createRemoteProvider } from './remoteProvider.ts'
import {
  emptySyncConfig,
  normalizeSyncConfig,
  validateSyncConfig,
  type GitHubSyncConfig,
  type SyncConfig,
  type SyncProvider,
  type WebDavSyncConfig,
} from './syncConfig.ts'
import { SyncConfigStore } from './syncStorage.ts'

export type SyncState = 'idle' | 'downloading' | 'completed' | 'error'

type SyncEvents = {
  state: (state: SyncState) => void
  config: (config: Readonly<SyncConfig>) => void
}

class SyncEventBus extends Events<SyncEvents> {
  emit<K extends keyof SyncEvents>(
    name: K,
    ...args: Parameters<SyncEvents[K]>
  ): void {
    this.trigger(name, ...args)
  }
}

export interface SyncApi {
  download(): Promise<SyncDownloadResult>
  getState(): SyncState
  getConfig(): Readonly<SyncConfig>
  updateConfig(config: SyncConfig): Promise<void>
  on<K extends keyof SyncEvents>(name: K, listener: SyncEvents[K]): () => void
}

export class SyncPlugin extends Plugin {
  static manifest = {
    id: 'sync',
    name: '同步',
    description: '从 WebDAV 或 GitHub 下载文件到浏览器 OPFS Vault。',
  }

  private readonly events = new SyncEventBus()
  private config: SyncConfig = { provider: 'none' }
  private store: SyncConfigStore | null = null
  private state: SyncState = 'idle'
  private running: Promise<SyncDownloadResult> | null = null

  async onload(): Promise<void> {
    if (
      this.app.startCondition !== 'opfs' ||
      !(this.app.adapter instanceof OpfsVault)
    )
      throw new Error('同步插件只支持浏览器 OPFS Vault')
    this.store = new SyncConfigStore(this.app.adapter.cacheKey)
    this.config = await this.store.load()
    this.configureRemoteSource(this.config)
    this.addSettingTab(new SyncSettingTab(this.app, this))

    const download = () => this.downloadWithNotice()
    this.addRibbonIcon({
      id: 'sync',
      title: '同步下载',
      icon: RefreshCw,
      position: 'bottom',
      onClick: download,
    })
    this.addCommand({
      id: 'download-now',
      name: '立即同步下载',
      callback: download,
    })
    this.registerApi<SyncApi>({
      download: () => this.download(),
      getState: () => this.state,
      getConfig: () => this.config,
      updateConfig: (config) => this.updateConfig(config),
      on: (name, listener) => this.events.on(name, listener),
    })
  }

  onunload(): void {
    this.app.workspace.setStatusBar('right', '')
    if (this.app.adapter instanceof OpfsVault)
      this.app.adapter.setRemoteSource(null)
    this.store = null
    this.running = null
  }

  getConfig(): Readonly<SyncConfig> {
    return this.config
  }

  getState(): SyncState {
    return this.state
  }

  async updateConfig(config: SyncConfig): Promise<void> {
    const normalized = normalizeSyncConfig(config)
    await this.store?.save(normalized)
    this.configureRemoteSource(normalized)
    this.config = normalized
    this.events.emit('config', normalized)
  }

  private configureRemoteSource(config: SyncConfig): void {
    if (!(this.app.adapter instanceof OpfsVault)) return
    try {
      validateSyncConfig(config)
      this.app.adapter.setRemoteSource(config.provider === 'none'
        ? null : createRemoteProvider(config))
    } catch {
      // Settings are saved as the user types; incomplete drafts are not sources.
      this.app.adapter.setRemoteSource(null)
    }
  }

  download(): Promise<SyncDownloadResult> {
    if (this.running) return this.running
    const run = this.runDownload()
    this.running = run
    void run
      .finally(() => {
        if (this.running === run) this.running = null
      })
      .catch(() => {})
    return run
  }

  async downloadWithNotice(): Promise<void> {
    try {
      const result = await this.download()
      const conflictText =
        result.conflicts.length > 0
          ? `，保留 ${result.conflicts.length} 个本地冲突文件`
          : ''
      const restartText = result.configurationDownloaded
        ? '；远端 .cnote 配置将在下次启动时生效'
        : ''
      new Notice(
        `同步下载完成：下载 ${result.downloaded}，跳过 ${result.skipped}${conflictText}${restartText}`,
      )
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      new Notice(`同步下载失败：${detail}`)
    }
  }

  private async runDownload(): Promise<SyncDownloadResult> {
    try {
      validateSyncConfig(this.config)
      if (this.config.provider === 'none') throw new Error('尚未配置同步服务')
      this.setState('downloading')
      const provider = createRemoteProvider(this.config)
      if (!(this.app.adapter instanceof OpfsVault))
        throw new Error('同步插件只支持浏览器 OPFS Vault')
      const result = await new SyncDownloadService(this.app.adapter).download(
        provider,
      )
      await this.app.vault.rebuild()
      await this.app.metadataCache.reload()
      // A synchronized batch may invalidate many Markdown entries at once.
      // Keep their CPU-heavy parsing off the UI thread; unchanged and
      // remote-only entries are still reused without entering the Worker.
      await this.app.metadataCache.rebuild({ preferWorker: true })
      this.setState('completed')
      return result
    } catch (error) {
      this.setState('error')
      throw error
    } finally {
      queueMicrotask(() => this.setState('idle'))
    }
  }

  private setState(state: SyncState): void {
    if (this.state === state) return
    this.state = state
    this.app.workspace.setStatusBar(
      'right',
      state === 'downloading' ? '正在同步下载…' : '',
    )
    this.events.emit('state', state)
  }
}

class SyncSettingTab extends PluginSettingTab {
  private readonly sync: SyncPlugin

  constructor(app: SyncPlugin['app'], plugin: SyncPlugin) {
    super(app, plugin)
    this.sync = plugin
  }

  display(): void {
    this.containerEl.replaceChildren()
    const config = this.sync.getConfig()
    new SettingNotice(this.containerEl)
      .setTitle('设备侧凭据')
      .setMessage(
        'Token、用户名和密码只保存在当前浏览器的 IndexedDB，不会写入 .cnote。未配置同步时，Vault 仍可完全离线使用。',
      )
    new Setting(this.containerEl)
      .setName('同步服务')
      .setDesc('当前实现采用拉取下载，不会删除或上传浏览器中的文件。')
      .addDropdown((dropdown) =>
        dropdown
          .addOption('none', '不配置')
          .addOption('webdav', 'WebDAV')
          .addOption('github', 'GitHub')
          .setValue(config.provider)
          .onChange(async (provider) => {
            await this.sync.updateConfig(
              emptySyncConfig(provider as SyncProvider),
            )
            this.display()
          }),
      )

    if (config.provider === 'webdav') this.renderWebDav(config)
    else if (config.provider === 'github') this.renderGitHub(config)

    if (config.provider !== 'none') {
      new Setting(this.containerEl)
        .setName('立即下载')
        .setDesc('获取远程文件列表，并下载新增或远程版本发生变化的文件。')
        .addButton((button) =>
          button
            .setButtonText('同步下载')
            .setCta()
            .onClick(async () => {
              button.setDisabled(true).setButtonText('正在下载…')
              try {
                await this.sync.downloadWithNotice()
              } finally {
                button.setDisabled(false).setButtonText('同步下载')
              }
            }),
        )
    }
  }

  private renderWebDav(config: WebDavSyncConfig): void {
    let draft = config
    const update = (patch: Partial<WebDavSyncConfig>) => {
      draft = { ...draft, ...patch }
      return this.sync.updateConfig(draft)
    }
    new Setting(this.containerEl)
      .setName('WebDAV 地址')
      .setDesc('例如 https://dav.example.com/remote.php/dav/files/user/')
      .addText((text) =>
        text
          .setPlaceholder('https://…')
          .setValue(config.endpoint)
          .onChange((endpoint) => update({ endpoint })),
      )
    new Setting(this.containerEl)
      .setName('远程根目录')
      .setDesc('可留空；路径相对于 WebDAV 地址。')
      .addText((text) =>
        text
          .setPlaceholder('cnote/MyVault')
          .setValue(config.rootPath)
          .onChange((rootPath) => update({ rootPath })),
      )
    new Setting(this.containerEl).setName('认证方式').addDropdown((dropdown) =>
      dropdown
        .addOption('basic', '用户名与密码')
        .addOption('bearer', 'Bearer Token')
        .setValue(config.authMode)
        .onChange(async (authMode) => {
          await update({ authMode: authMode as WebDavSyncConfig['authMode'] })
          this.display()
        }),
    )
    if (config.authMode === 'basic') {
      new Setting(this.containerEl)
        .setName('用户名')
        .addText((text) =>
          text
            .setValue(config.username)
            .onChange((username) => update({ username })),
        )
    }
    new Setting(this.containerEl)
      .setName(config.authMode === 'basic' ? '密码或应用密码' : 'Token')
      .addText((text) =>
        text
          .setInputType('password')
          .setValue(config.secret)
          .onChange((secret) => update({ secret })),
      )
  }

  private renderGitHub(config: GitHubSyncConfig): void {
    let draft = config
    const update = (patch: Partial<GitHubSyncConfig>) => {
      draft = { ...draft, ...patch }
      return this.sync.updateConfig(draft)
    }
    new Setting(this.containerEl).setName('仓库所有者').addText((text) =>
      text
        .setPlaceholder('owner')
        .setValue(config.owner)
        .onChange((owner) => update({ owner })),
    )
    new Setting(this.containerEl).setName('仓库名').addText((text) =>
      text
        .setPlaceholder('notes')
        .setValue(config.repository)
        .onChange((repository) => update({ repository })),
    )
    new Setting(this.containerEl).setName('分支').addText((text) =>
      text
        .setPlaceholder('main')
        .setValue(config.branch)
        .onChange((branch) => update({ branch })),
    )
    new Setting(this.containerEl)
      .setName('仓库内根目录')
      .setDesc('可留空。')
      .addText((text) =>
        text
          .setPlaceholder('vault')
          .setValue(config.rootPath)
          .onChange((rootPath) => update({ rootPath })),
      )
    new Setting(this.containerEl)
      .setName('Personal access token')
      .setDesc('公开仓库可以留空。')
      .addText((text) =>
        text
          .setInputType('password')
          .setValue(config.token)
          .onChange((token) => update({ token })),
      )
  }
}
