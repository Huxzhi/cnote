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
import { SyncRevisionStore } from './syncStorage.ts'
import { readPendingFileChanges, readPendingArchiveChanges } from '../../../vault/adapters/opfsState.ts'
import { syncConflictPaths } from './syncSummary.ts'
import { createBackupZip } from '../../../lib/zipBackup.ts'
import { EditableFileView } from '../../../components/FileView.ts'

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
    version: '1.0.0', apiVersion: 1, execution: 'host',
    permissions: ["metadata.read","vault.read","ui.views","ui.commands","vault.write","vault.delete","network.fetch"],
    vaultPaths: ['**'],

    id: 'sync',
    name: '同步',
    description: '从 WebDAV 或 GitHub 下载文件到浏览器 OPFS Vault。',
  }

  private readonly events = new SyncEventBus()
  private config: SyncConfig = { provider: 'none' }
  private store: SyncConfigStore | null = null
  private state: SyncState = 'idle'
  private running: Promise<SyncDownloadResult> | null = null

  watchStatus(callback: () => void): () => void {
    const stops = [this.events.on('state', callback), this.events.on('config', callback),
      this.app.vault.on('modify', callback), this.app.vault.on('entry-change', callback)]
    return () => stops.forEach(stop => stop())
  }

  async getSummary() {
    if (!(this.app.adapter instanceof OpfsVault)) throw new Error('仅支持 OPFS Vault')
    const key = this.app.adapter.cacheKey
    const [pending, archives, revisions] = await Promise.all([
      readPendingFileChanges(key), readPendingArchiveChanges(key), new SyncRevisionStore(key).read(),
    ])
    let providerId: string | undefined
    try { if (this.config.provider !== 'none') providerId = createRemoteProvider(this.config).id } catch { /* Incomplete settings. */ }
    const files = this.app.vault.getFiles()
    const downloaded = files.filter(file => this.app.vault.isFileDownloaded(file.path)).length
    return { downloaded, remoteOnly: files.length - downloaded, pending, archives,
      conflicts: syncConflictPaths(pending, revisions, providerId, archives.map(archive => archive.root)) }
  }

  async exportDownloaded(): Promise<void> {
    const vault = this.app.vault
    if (this.app.workspace.listViewInstances().some(view => view instanceof EditableFileView && (view.isDirty() || !view.canReplaceContent())))
      throw new Error('请先保存编辑内容并处理保存冲突，再导出备份')
    const files: { path: string; stat: { size: number } }[] = []
    const remoteOnly: string[] = []
    const folders = ['']
    for (let index = 0; index < folders.length; index++) {
      for (const entry of await vault.list(folders[index])) {
        if (entry.kind === 'folder') { folders.push(entry.path); continue }
        const stat = await vault.stat(entry.path)
        if (!stat) throw new Error(`文件状态变化，请重试：${entry.path}`)
        if (stat.availability === 'remote') remoteOnly.push(entry.path)
        else files.push({ path: entry.path, stat })
      }
    }
    if (files.reduce((sum, file) => sum + file.stat.size, 0) > 256 * 1024 * 1024)
      throw new Error('已下载内容超过 256 MiB，暂不支持一次性 ZIP 备份')
    const summary = await this.getSummary()
    async function* entries() {
      for (const file of files) {
        const stat = await vault.stat(file.path)
        if (!stat || stat.availability === 'remote') throw new Error(`文件状态变化，请重试：${file.path}`)
        yield { path: `vault/${file.path}`, data: await vault.readBinary(file.path) }
      }
      yield { path: 'backup-manifest.json', data: new TextEncoder().encode(JSON.stringify({
        version: 1, createdAt: new Date().toISOString(), downloadedOnly: true,
        files: files.map(file => file.path),
        remoteOnly,
        pendingChanges: summary.pending, pendingArchives: summary.archives,
      }, null, 2)) }
    }
    const blob = await createBackupZip(entries())
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url; link.download = `cnote-backup-${new Date().toISOString().slice(0, 10)}.zip`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
    new Notice(`已导出 ${files.length} 个已下载文件；仅远端文件列在备份清单中`)
  }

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
        `拉取完成：下载 ${result.downloaded}，跳过 ${result.skipped}${conflictText}${restartText}；本地修改未上传`,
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
  private stopStatus: (() => void) | undefined
  private statusTimer: ReturnType<typeof setTimeout> | undefined

  override hide(): void {
    this.stopStatus?.(); this.stopStatus = undefined
    clearTimeout(this.statusTimer)
  }

  constructor(app: SyncPlugin['app'], plugin: SyncPlugin) {
    super(app, plugin)
    this.sync = plugin
  }

  display(): void {
    this.hide()
    this.containerEl.replaceChildren()
    const config = this.sync.getConfig()
    const summaryNotice = new SettingNotice(this.containerEl).setTitle('拉取模式 · 本地修改不会上传').setMessage('正在读取本地状态…')
    const details = document.createElement('details')
    const heading = document.createElement('summary')
    heading.textContent = '冲突与未上传文件'
    const list = document.createElement('div')
    details.append(heading, list); this.containerEl.append(details)
    let request = 0
    const refresh = async () => {
      const current = ++request
      try {
        const summary = await this.sync.getSummary()
        if (current !== request || !this.containerEl.contains(summaryNotice.noticeEl)) return
        summaryNotice.setMessage(`已下载 ${summary.downloaded} · 仅远端 ${summary.remoteOnly} · 未上传修改 ${summary.pending.length} · 未上传 metadata 归档 ${summary.archives.length} · 冲突 ${summary.conflicts.length}`)
        list.replaceChildren()
        const conflicts = new Set(summary.conflicts)
        const paths = new Map(summary.pending.map(change => [change.path, change.operation === 'remove' ? '本地已删除，未上传' : '本地已修改，未上传']))
        for (const path of conflicts) paths.set(path, '本地与远端冲突，已保留本地')
        for (const [path, state] of paths) {
          const row = document.createElement('div')
          const button = document.createElement('button')
          button.textContent = path
          button.disabled = !this.app.vault.getEntry(path)
          button.onclick = () => { void this.app.workspace.openFile(path).catch(error => new Notice(String(error))) }
          row.append(button, ` — ${state}`); list.append(row)
        }
        if (!paths.size) list.textContent = '没有待处理的文件修改'
      } catch (error) { if (current === request) summaryNotice.setMessage(`无法读取状态：${String(error)}`) }
    }
    this.stopStatus = this.sync.watchStatus(() => {
      clearTimeout(this.statusTimer)
      this.statusTimer = setTimeout(() => { void refresh() }, 150)
    })
    void refresh()
    new Setting(this.containerEl).setName('导出已下载内容').setDesc('下载 ZIP 备份（最多 256 MiB）。包含已保存文件和未下载文件清单，不包含设备侧同步凭据；解压后 vault 目录可作为本地 Vault 打开。')
      .addButton(button => button.setButtonText('导出 ZIP').onClick(async () => {
        button.setDisabled(true)
        try { await this.sync.exportDownloaded() }
        catch (error) { new Notice(`导出失败：${error instanceof Error ? error.message : error}`) }
        finally { button.setDisabled(false) }
      }))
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
        .setDesc('刷新远程目录与缓存；普通文件按需下载，本地修改不会上传。')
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
