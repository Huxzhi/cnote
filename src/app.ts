import { Events, Component } from './events.ts';
import type { Vault } from './vault/vault.ts';
import { basename } from './vault/vault.ts';
import type { PluginDataStore } from './vault/config.ts';
import type { Workspace } from './workspace/workspace.ts';

export type AppEvents = {
  'vault-changed': (vault: Vault | null) => void;
};

// 应用上下文：把 workspace、vault 与应用级动作捆给视图与插件。
export class App extends Events<AppEvents> {
  readonly workspace: Workspace;
  private vault: Vault | null = null;
  private vaultSubs = new Component();
  private pluginData: PluginDataStore | null;

  constructor(workspace: Workspace, pluginData: PluginDataStore | null = null) {
    super();
    this.workspace = workspace;
    this.pluginData = pluginData;
  }

  readPluginData(id: string): Promise<unknown | null> {
    return this.pluginData ? this.pluginData.readPluginData(id) : Promise.resolve(null);
  }

  writePluginData(id: string, data: unknown): Promise<void> {
    return this.pluginData ? this.pluginData.writePluginData(id, data) : Promise.resolve();
  }

  getVault(): Vault | null {
    return this.vault;
  }

  setVault(vault: Vault): void {
    this.vault = vault;
    this.bindLeafCoordination(vault);
    this.trigger('vault-changed', vault);
  }

  // 已打开 leaf 与文件事件的协调（重命名跟随、删除关闭），换库时重绑
  private bindLeafCoordination(vault: Vault): void {
    this.vaultSubs.unload();
    this.vaultSubs.register(
      vault.on('rename', (oldPath, newPath) => {
        const open = this.findMarkdownLeaf(oldPath);
        if (!open) return;
        // 先建新 leaf 再关旧的：旧的若是主区最后一个 tab，先关会 no-op 留下脏 tab
        this.workspace.createLeaf({ type: 'markdown', title: basename(newPath), state: { path: newPath } });
        this.workspace.closeLeaf(open.id);
      }),
    );
    this.vaultSubs.register(
      vault.on('delete', (path) => {
        const open = this.findMarkdownLeaf(path);
        if (open) this.workspace.closeLeaf(open.id); // 事件在删除之后：编辑器 stat 守卫让冲刷安全落空
      }),
    );
  }

  private findMarkdownLeaf(path: string) {
    return this.workspace
      .listLeaves()
      .find(
        (l) =>
          l.view.type === 'markdown' &&
          (l.view.state as { path?: string } | null)?.path === path,
      );
  }

  /** 已打开则激活，否则在主区新建 markdown leaf */
  openFile(path: string): void {
    const existing = this.findMarkdownLeaf(path);
    if (existing) {
      this.workspace.setActiveLeaf(existing.id);
      return;
    }
    this.workspace.createLeaf({ type: 'markdown', title: basename(path), state: { path } });
  }

  /** 单例视图 tab 的去重打开（设置页等） */
  openViewTab(type: string, title: string): void {
    const existing = this.workspace.listLeaves().find((l) => l.view.type === type);
    if (existing) {
      this.workspace.setActiveLeaf(existing.id);
      return;
    }
    this.workspace.createLeaf({ type, title, state: null });
  }
}
