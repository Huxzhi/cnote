import { Events, Component } from './events.ts';
import type { App } from './app.ts';
import type { StorageLike, ViewFactory, RibbonAction } from './workspace/workspace.ts';

export const PLUGINS_STORAGE_KEY = 'cnote:plugins';

// 插件基类：一切注册（视图/事件/ribbon）都挂在 Component 上，禁用时统一清理。
export abstract class Plugin extends Component {
  readonly app: App;

  constructor(app: App) {
    super();
    this.app = app;
  }

  abstract onload(): void | Promise<void>;
  onunload?(): void;

  /** 注册视图；插件卸载时自动注销（对应 leaf 退回占位） */
  protected registerView(type: string, factory: ViewFactory): void {
    this.app.workspace.registerView(type, factory);
    this.register(() => this.app.workspace.unregisterView(type));
  }

  /** 添加 ribbon 图标；插件卸载时自动移除 */
  protected addRibbonIcon(action: RibbonAction): void {
    this.register(this.app.workspace.addRibbonAction(action));
  }
}

export interface PluginManifest {
  id: string;
  name: string;
  description: string;
}

// 插件类本身即注册单元：带静态 manifest 元数据的构造函数。
export interface PluginClass {
  readonly manifest: PluginManifest;
  new (app: App): Plugin;
}

export class PluginManager extends Events<{ change: () => void }> {
  private app: App;
  private storage: StorageLike;
  private classes: PluginClass[];
  private active = new Map<string, Plugin>();
  private stored: Record<string, boolean>;

  constructor(app: App, storage: StorageLike, classes: PluginClass[]) {
    super();
    this.app = app;
    this.storage = storage;
    this.classes = classes;
    this.stored = this.loadStored();
  }

  private loadStored(): Record<string, boolean> {
    try {
      const raw = this.storage.getItem(PLUGINS_STORAGE_KEY);
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  }

  private persist(id: string, enabled: boolean): void {
    this.stored[id] = enabled;
    try {
      this.storage.setItem(PLUGINS_STORAGE_KEY, JSON.stringify(this.stored));
    } catch {
      // 忽略写入失败
    }
  }

  list(): Array<{ manifest: PluginManifest; enabled: boolean }> {
    return this.classes.map((cls) => ({
      manifest: cls.manifest,
      enabled: this.isEnabled(cls.manifest.id),
    }));
  }

  isEnabled(id: string): boolean {
    return this.active.has(id);
  }

  /** 启动时调用：未存储过的插件默认启用 */
  async loadInitial(): Promise<void> {
    for (const cls of this.classes) {
      if (this.stored[cls.manifest.id] ?? true) await this.enable(cls.manifest.id);
    }
  }

  async enable(id: string): Promise<void> {
    if (this.active.has(id)) return;
    const cls = this.classes.find((c) => c.manifest.id === id);
    if (!cls) throw new Error(`未知插件: "${id}"`);
    const plugin = new cls(this.app);
    try {
      await plugin.onload();
    } catch (err) {
      plugin.unload(); // 回滚 onload 中已注册的部分
      this.persist(id, false);
      console.error(`插件 "${id}" 启用失败:`, err);
      this.trigger('change');
      return;
    }
    this.active.set(id, plugin);
    this.persist(id, true);
    this.trigger('change');
  }

  disable(id: string): void {
    const plugin = this.active.get(id);
    if (!plugin) return;
    plugin.onunload?.();
    plugin.unload();
    this.active.delete(id);
    this.persist(id, false);
    this.trigger('change');
  }
}
