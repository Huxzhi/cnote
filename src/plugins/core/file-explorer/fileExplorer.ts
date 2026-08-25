import { Plugin } from '../../plugins.ts'
import { FileTreeView } from './fileTree.ts'

// 核心插件：注册左侧栏文件树，并负责“选择/重开文件夹”的入口（File
// System Access 后端只有文件树 UI 需要，所以放在这里而非 App）。
export class FileExplorerPlugin extends Plugin {
  static manifest = {
    id: 'file-explorer',
    name: '文件浏览器',
    description: '左侧栏文件树，支持惰性展开与文件增删改。',
  }

  onload(): void {
    this.registerView('file-tree', (leaf) => new FileTreeView(leaf))

    this.ensureFileTreeLeaf()
    this.register(
      this.app.workspace.on('file-reveal', (path) => {
        void this.revealPath(path)
      }),
    )
  }

  private ensureFileTreeLeaf(): string {
    const ws = this.app.workspace
    const existing = ws.listLeaves().find((leaf) =>
      leaf.view.type === 'file-tree'
    )
    return existing?.id ?? ws.createLeaf(
      { type: 'file-tree', title: '文件' },
      { region: 'left' },
    )
  }

  private async revealPath(path: string): Promise<void> {
    const ws = this.app.workspace
    const id = this.ensureFileTreeLeaf()
    const leaf = ws.getOrCreateRuntimeLeaf(id)
    if (!leaf) return
    // 只显示辅助 Leaf，不改变当前编辑器的 activeLeaf。
    leaf.reveal()
    const view = ws.getOrCreateViewInstance(id)
    if (view instanceof FileTreeView) await view.revealPath(path)
  }
}
