import type { IconNode } from 'lucide'
import type { App } from '../App.ts'
import type { Command } from '../commands.ts'
import { Component } from '../components/Component.ts'
import { EditableFileView } from '../components/FileView.ts'
import { Events } from '../events.ts'
import { createPluginContext, type PluginContext } from './context.ts'
import { compatibleVersion, validateContract, type PluginContract } from './manifest.ts'
import type { SettingTab } from '../settings/index.ts'
import type {
  MarkdownEditorApi,
  MarkdownEditorExtensionFactory,
  MarkdownEditorExtensionOptions,
} from './core/editor/cm6/extensionRegistry.ts'
import type { MarkdownEditorContextMenuCommand } from './core/editor/cm6/contextMenu.ts'
import type { RibbonAction, ViewFactory } from '../workspace/workspace.ts'
import type { StorageLike } from '../workspace/model.ts'

export const PLUGINS_STORAGE_KEY = 'cnote:community-plugins'

// 插件基类：一切注册（视图/事件/ribbon）都挂在 Component 上，禁用时统一清理。
export abstract class Plugin extends Component {
  readonly app: App
  readonly manifest: PluginManifest
  private readonly lifetime = new AbortController()
  private cachedContext: PluginContext | null = null
  readonly signal = this.lifetime.signal

  constructor(app: App) {
    super()
    this.app = app
    // 由子类静态 manifest 得到本插件元数据（new.target 是被实例化的具体子类）
    this.manifest = (new.target as unknown as PluginClass).manifest
  }

  /** 供外部动态插件和契约测试访问受权限约束的 SDK 上下文。 */
  get context(): PluginContext {
    return (this.cachedContext ??= createPluginContext(this))
  }

  abort(): void {
    this.lifetime.abort()
  }

  override register(dispose: () => void): void {
    if (this.signal.aborted) dispose()
    else super.register(dispose)
  }

  override unload(): void {
    this.lifetime.abort()
    super.unload()
  }

  private requirePermission(permission: string): void {
    if (
      this.manifest.permissions &&
      !this.manifest.permissions.includes(permission)
    ) {
      throw new Error(`插件 ${this.manifest.id} 未声明权限：${permission}`)
    }
  }

  abstract onload(): void | Promise<void>
  onunload?(): void

  /** 注册视图；插件卸载时自动注销（对应 leaf 退回占位） */
  protected registerView(
    type: string,
    factory: ViewFactory,
    icon?: IconNode,
  ): void {
    this.requirePermission('ui.views')
    this.app.workspace.registerView(type, factory, icon)
    this.register(() => this.app.workspace.unregisterView(type))
  }

  /** 添加 ribbon 图标；插件卸载时自动移除 */
  protected addRibbonIcon(action: RibbonAction): void {
    this.requirePermission('ui.commands')
    this.register(this.app.workspace.addRibbonAction(action))
  }

  /** 读取本插件持久化数据（.cnote/plugins/<id>/data.json） */
  protected loadData<T = unknown>(): Promise<T | null> {
    return this.app.readPluginData(this.manifest.id) as Promise<T | null>
  }

  /** 写入本插件持久化数据 */
  protected saveData(data: unknown): Promise<void> {
    return this.app.writePluginData(this.manifest.id, data)
  }

  /** 对外暴露插件 API；插件卸载时自动撤销 */
  protected registerApi<T>(api: T): void {
    this.register(this.app.registerPluginApi(this.manifest.id, api))
  }

  /** 注册文件后缀对应的视图类型；插件卸载时自动撤销 */
  protected registerFileViewType(extension: string, viewType: string): void {
    this.register(this.app.workspace.registerFileViewType(extension, viewType))
  }

  /** 注册命令和默认快捷键；实际 id 自动加上插件前缀。 */
  protected addCommand(command: Command): void {
    this.requirePermission('ui.commands')
    this.register(
      this.app.commands.addCommand({
        ...command,
        id: `${this.manifest.id}:${command.id}`,
      }),
    )
  }

  /** 注册插件自己的设置分类；插件卸载时自动移除。 */
  protected addSettingTab(tab: SettingTab): void {
    this.register(this.app.settings.addSettingTab(tab))
  }

  /** 注册可随插件生命周期动态装卸的 CM6 扩展。 */
  protected registerEditorExtension(
    id: string,
    factory: MarkdownEditorExtensionFactory,
    options?: MarkdownEditorExtensionOptions,
  ): void {
    this.requirePermission('editor.extension')
    const editor = this.app.getPluginApi<MarkdownEditorApi>('markdown-editor')
    if (!editor)
      throw new Error('Markdown editor extension registry is unavailable')
    this.register(
      editor.registerExtension(
        `${this.manifest.id}:${id}`,
        factory,
        options,
      ),
    )
  }

  /** 向 Markdown 编辑器右键菜单注册命令；插件卸载时自动移除。 */
  protected registerEditorContextMenuCommand(
    command: MarkdownEditorContextMenuCommand,
  ): void {
    this.requirePermission('editor.extension')
    const editor = this.app.getPluginApi<MarkdownEditorApi>('markdown-editor')
    if (!editor)
      throw new Error('Markdown editor context menu registry is unavailable')
    this.register(editor.registerContextMenuCommand({
      ...command,
      id: `${this.manifest.id}:${command.id}`,
    }))
  }
}

export interface PluginManifest extends PluginContract {
  id: string
  name: string
  description: string
  /** 未出现过用户偏好时是否自动启用；大型可选插件可按需启用。 */
  defaultEnabled?: boolean
}

// 插件类本身即注册单元：带静态 manifest 元数据的构造函数。
export interface PluginClass {
  readonly manifest: PluginManifest
  new (app: App): Plugin
}

export class PluginManager extends Events<{ change: () => void }> {
  private app: App
  private storage: StorageLike
  private plugins: PluginClass[]
  private corePlugins: PluginClass[]
  private active = new Map<string, Plugin>()
  private loading = new Map<string, { promise: Promise<void>; cancelled: boolean; plugin?: Plugin }>()
  private stopping = new Map<string, Promise<void>>()
  private disposed = false
  private stored: Record<string, boolean>
  private externalIds = new Set<string>()
  externalErrors: string[] = []
  private externalRefresh: Promise<void> | null = null

  isExternal(id: string): boolean { return this.externalIds.has(id) }

  refreshExternal(): Promise<void> {
    if (this.externalRefresh) return this.externalRefresh
    this.externalRefresh = (async () => {
      if ([...this.externalIds].some(id => this.active.has(id) || this.loading.has(id)))
        throw new Error('请先停用动态插件，再重新扫描')
      const { discoverExternalPlugins } = await import('./runtimeLoader.ts')
      const bundled = [...this.corePlugins, ...this.plugins.filter(cls => !this.externalIds.has(cls.manifest.id))]
      const result = await discoverExternalPlugins(this.app, new Set(bundled.map(cls => cls.manifest.id)))
      this.plugins = [...this.plugins.filter(cls => !this.externalIds.has(cls.manifest.id)), ...result.plugins]
      this.externalIds = new Set(result.plugins.map(cls => cls.manifest.id))
      this.externalErrors = result.errors
      this.trigger('change')
    })().finally(() => { this.externalRefresh = null })
    return this.externalRefresh
  }

  async approveExternal(id: string): Promise<void> {
    const { approveExternalPlugin } = await import('./runtimeLoader.ts')
    await approveExternalPlugin(this.app, id)
  }

  async revokeExternal(id: string): Promise<void> {
    await this.disable(id)
    const { revokeExternalPlugin } = await import('./runtimeLoader.ts')
    revokeExternalPlugin(this.app, id)
  }

  // corePlugins 始终加载、不进设置列表、不可禁用（如编辑器、文件树）；
  // plugins 是用户可在设置里启停的可选插件。
  constructor(
    app: App,
    storage: StorageLike,
    plugins: PluginClass[],
    corePlugins: PluginClass[] = [],
  ) {
    super()
    this.app = app
    this.storage = storage
    this.plugins = plugins
    this.corePlugins = corePlugins
    this.stored = this.loadStored()
  }

  private loadStored(): Record<string, boolean> {
    try {
      const raw = this.storage.getItem(PLUGINS_STORAGE_KEY)
      if (!raw) return {}
      const parsed: unknown = JSON.parse(raw)
      return typeof parsed === 'object' && parsed !== null
        ? (parsed as Record<string, boolean>)
        : {}
    } catch {
      return {}
    }
  }

  private persist(id: string, enabled: boolean): void {
    this.stored[id] = enabled
    try {
      this.storage.setItem(PLUGINS_STORAGE_KEY, JSON.stringify(this.stored))
    } catch {
      // 忽略写入失败
    }
  }

  // 设置列表只展示可选插件；核心插件对用户不可见、不可禁用
  list(): Array<{ manifest: PluginManifest; enabled: boolean }> {
    return this.plugins.map((cls) => ({
      manifest: cls.manifest,
      enabled: this.isEnabled(cls.manifest.id),
    }))
  }

  isEnabled(id: string): boolean {
    return this.active.has(id)
  }

  /** 启动时调用：核心插件无条件加载，可选插件按存储状态（默认启用） */
  async loadInitial(): Promise<void> {
    for (const cls of this.corePlugins) await this.load(cls, false)
    for (const cls of this.plugins) {
      if (this.stored[cls.manifest.id] ?? cls.manifest.defaultEnabled ?? true)
        try { await this.load(cls, false) } catch (error) { console.error('Plugin startup skipped:', error) }
    }
  }

  async enable(id: string): Promise<void> {
    const cls = this.plugins.find((c) => c.manifest.id === id)
    if (!cls) throw new Error(`未知插件: "${id}"`)
    await this.load(cls, true)
  }

  // persist=true 时把启停结果写入存储（用户显式启用/onload 失败）；
  // 初始加载 persist=false，不覆盖已存储的默认值。
  private async load(cls: PluginClass, persist: boolean, ancestors: string[] = []): Promise<void> {
    const id = cls.manifest.id
    if (ancestors.includes(id)) throw new Error(`插件循环依赖：${[...ancestors, id].join(' → ')}`)
    validateContract(cls.manifest)
    this.validateDependencies(cls, [])
    if (this.disposed) return
    const stopping = this.stopping.get(id)
    if (stopping) { await stopping; return this.load(cls, persist) }
    const loading = this.loading.get(id)
    if (loading) return loading.promise
    if (this.active.has(id)) return
    const entry: { promise: Promise<void>; cancelled: boolean; plugin?: Plugin } = { promise: Promise.resolve(), cancelled: false }
    this.loading.set(id, entry)
    entry.promise = Promise.resolve().then(async () => {
      for (const dependency of Object.keys(cls.manifest.dependencies ?? {})) {
        const target = [...this.corePlugins, ...this.plugins].find(plugin => plugin.manifest.id === dependency)!
        await this.load(target, persist, [...ancestors, id])
        if (!this.active.has(dependency)) throw new Error(`依赖插件未启用：${dependency}`)
      }
      if (entry.cancelled || this.disposed) return
      const plugin = new cls(this.app)
      entry.plugin = plugin
      try {
        await plugin.onload()
      } catch (err) {
        this.cleanup(plugin)
        if (persist) this.persist(id, false)
        console.error(`插件 "${id}" 启用失败:`, err)
        this.trigger('change')
        if (persist) throw err
        return
      }
      if (entry.cancelled || this.disposed) { this.cleanup(plugin); return }
      this.active.set(id, plugin)
      if (persist) this.persist(id, true)
      this.trigger('change')
    }).finally(() => { if (this.loading.get(id) === entry) this.loading.delete(id) })
    return entry.promise
  }

  disable(id: string): Promise<void> {
    if (this.corePlugins.some(cls => cls.manifest.id === id)) return Promise.reject(new Error('核心插件不能停用'))
    const dependents = [...this.active.keys(), ...this.loading.keys()].filter(other => other !== id &&
      [...this.plugins, ...this.corePlugins].find(cls => cls.manifest.id === other)?.manifest.dependencies?.[id])
    if (dependents.length) return Promise.reject(new Error(`请先停用依赖此插件的功能：${[...new Set(dependents)].join('、')}`))
    const previous = this.stopping.get(id)
    if (previous) return previous
    const loading = this.loading.get(id)
    if (loading) { loading.cancelled = true; loading.plugin?.abort() }
    const pending = Promise.resolve().then(async () => {
      await loading?.promise
      const plugin = this.active.get(id)
      if (plugin) {
        await this.prepareViews()
        this.cleanup(plugin)
        this.active.delete(id)
      }
      this.persist(id, false)
      this.trigger('change')
    }).finally(() => this.stopping.delete(id))
    this.stopping.set(id, pending)
    return pending
  }

  private validateDependencies(cls: PluginClass, trail: string[]): void {
    const id = cls.manifest.id
    for (const [consumerId, consumer] of this.active) {
      const range = consumer.manifest.optionalDependencies?.[id]
      if (range && !compatibleVersion(cls.manifest.version ?? '1.0.0', range))
        throw new Error(`可选依赖版本不兼容：${consumerId} 需要 ${id} ${range}`)
    }
    if (trail.includes(id)) throw new Error(`插件循环依赖：${[...trail, id].join(' → ')}`)
    for (const [dependency, range] of Object.entries(cls.manifest.dependencies ?? {})) {
      const target = [...this.corePlugins, ...this.plugins].find(candidate => candidate.manifest.id === dependency)
      if (!target) throw new Error(`缺少插件依赖：${dependency}`)
      if (!compatibleVersion(target.manifest.version ?? '1.0.0', range)) throw new Error(`依赖版本不兼容：${dependency} ${range}`)
      this.validateDependencies(target, [...trail, id])
    }
    for (const [dependency, range] of Object.entries(cls.manifest.optionalDependencies ?? {})) {
      const target = [...this.corePlugins, ...this.plugins].find(candidate => candidate.manifest.id === dependency)
      if (this.active.has(dependency) && target && !compatibleVersion(target.manifest.version ?? '1.0.0', range))
        throw new Error(`可选依赖版本不兼容：${dependency}`)
    }
  }

  private async prepareViews(): Promise<void> {
    const views = this.app.workspace?.listViewInstances() ?? []
    for (const view of views)
      if (view instanceof EditableFileView) await view.prepareClose()
    if (views.some(view => view instanceof EditableFileView && !view.canReplaceContent()))
      throw new Error('保存期间笔记再次变化，请保存后重试')
  }

  private cleanup(plugin: Plugin): void {
    try { plugin.onunload?.() } catch (error) { console.error('Plugin cleanup failed:', error) }
    try { plugin.unload() } catch (error) { console.error('Plugin registration cleanup failed:', error) }
  }

  /** 卸载所有已激活插件（切库时用），不改动持久化的启停状态 */
  async disposeAll(): Promise<void> {
    await this.prepareViews()
    this.disposed = true
    for (const entry of this.loading.values()) { entry.cancelled = true; entry.plugin?.abort() }
    await Promise.allSettled([...this.loading.values()].map(entry => entry.promise))
    await Promise.allSettled(this.stopping.values())
    try { await this.prepareViews() } catch (error) { this.disposed = false; throw error }
    for (const id of [...this.active.keys()].reverse()) {
      const plugin = this.active.get(id)!
      this.cleanup(plugin)
      this.active.delete(id)
    }
    this.trigger('change')
  }
}
