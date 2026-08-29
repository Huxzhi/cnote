import type { IconNode } from 'lucide'
import type { App } from '../App.ts'
import type { Command } from '../commands.ts'
import { Component } from '../components/Component.ts'
import { Events } from '../events.ts'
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

  constructor(app: App) {
    super()
    this.app = app
    // 由子类静态 manifest 得到本插件元数据（new.target 是被实例化的具体子类）
    this.manifest = (new.target as unknown as PluginClass).manifest
  }

  abstract onload(): void | Promise<void>
  onunload?(): void

  /** 注册视图；插件卸载时自动注销（对应 leaf 退回占位） */
  protected registerView(
    type: string,
    factory: ViewFactory,
    icon?: IconNode,
  ): void {
    this.app.workspace.registerView(type, factory, icon)
    this.register(() => this.app.workspace.unregisterView(type))
  }

  /** 添加 ribbon 图标；插件卸载时自动移除 */
  protected addRibbonIcon(action: RibbonAction): void {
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
    this.register(this.app.registerFileViewType(extension, viewType))
  }

  /** 注册命令和默认快捷键；实际 id 自动加上插件前缀。 */
  protected addCommand(command: Command): void {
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
    const editor = this.app.getPluginApi<MarkdownEditorApi>('markdown-editor')
    if (!editor)
      throw new Error('Markdown editor context menu registry is unavailable')
    this.register(editor.registerContextMenuCommand({
      ...command,
      id: `${this.manifest.id}:${command.id}`,
    }))
  }
}

export interface PluginManifest {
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
  private stored: Record<string, boolean>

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
        await this.load(cls, false)
    }
  }

  async enable(id: string): Promise<void> {
    const cls = this.plugins.find((c) => c.manifest.id === id)
    if (!cls) throw new Error(`未知插件: "${id}"`)
    await this.load(cls, true)
  }

  // persist=true 时把启停结果写入存储（用户显式启用/onload 失败）；
  // 初始加载 persist=false，不覆盖已存储的默认值。
  private async load(cls: PluginClass, persist: boolean): Promise<void> {
    const id = cls.manifest.id
    if (this.active.has(id)) return
    const plugin = new cls(this.app)
    try {
      await plugin.onload()
    } catch (err) {
      plugin.unload() // 回滚 onload 中已注册的部分
      if (persist) this.persist(id, false)
      console.error(`插件 "${id}" 启用失败:`, err)
      this.trigger('change')
      return
    }
    this.active.set(id, plugin)
    if (persist) this.persist(id, true)
    this.trigger('change')
  }

  disable(id: string): void {
    const plugin = this.active.get(id)
    if (!plugin) return
    plugin.onunload?.()
    plugin.unload()
    this.active.delete(id)
    this.persist(id, false)
    this.trigger('change')
  }

  /** 卸载所有已激活插件（切库时用），不改动持久化的启停状态 */
  disposeAll(): void {
    for (const id of [...this.active.keys()]) {
      const plugin = this.active.get(id)!
      plugin.onunload?.()
      plugin.unload()
      this.active.delete(id)
    }
    this.trigger('change')
  }
}
