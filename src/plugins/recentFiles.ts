import { Plugin } from '../plugins.ts';
import type { PluginDefinition } from '../plugins.ts';
import type { App } from '../app.ts';

const MAX_RECENT = 20;

// 演示插件：记录本次会话打开过的 Markdown 文件（不持久化）。
class RecentFilesPlugin extends Plugin {
  private paths: string[] = [];
  private renderers = new Set<() => void>();

  onload(): void {
    this.registerView('recent-files', () => {
      const el = document.createElement('div');
      el.className = 'recent-files';
      const renderList = () => {
        el.innerHTML = '';
        if (this.paths.length === 0) {
          el.textContent = '还没有打开过文件';
          el.classList.add('recent-files--empty');
          return;
        }
        el.classList.remove('recent-files--empty');
        for (const path of this.paths) {
          const row = document.createElement('div');
          row.className = 'recent-files__row';
          row.textContent = path;
          row.title = path;
          row.addEventListener('click', () => this.app.openFile(path));
          el.appendChild(row);
        }
      };
      this.renderers.add(renderList);
      renderList();
      return {
        el,
        destroy: () => {
          this.renderers.delete(renderList);
        },
      };
    });

    this.register(
      this.app.workspace.on('active-leaf-change', (leafId) => {
        const leaf = this.app.workspace.getLeaf(leafId);
        if (!leaf || leaf.view.type !== 'markdown') return;
        const path = (leaf.view.state as { path?: string } | null)?.path;
        if (!path) return;
        this.paths = [path, ...this.paths.filter((p) => p !== path)].slice(0, MAX_RECENT);
        for (const render of this.renderers) render();
      }),
    );

    // 右侧栏没有本视图的 leaf 时补一个
    const ws = this.app.workspace;
    if (!ws.listLeaves().some((l) => l.view.type === 'recent-files')) {
      ws.createLeaf({ type: 'recent-files', title: '最近文件' }, { region: 'right' });
    }
  }
}

export const recentFilesPlugin: PluginDefinition = {
  id: 'recent-files',
  name: '最近文件',
  description: '记录本次会话打开过的 Markdown 文件，点击可重新打开。',
  create: (app: App) => new RecentFilesPlugin(app),
};
