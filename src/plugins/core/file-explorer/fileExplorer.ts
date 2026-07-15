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

    // 左侧栏没有文件树 leaf 时补一个
    const ws = this.app.workspace
    if (!ws.listLeaves().some((l) => l.view.type === 'file-tree')) {
      ws.createLeaf({ type: 'file-tree', title: '文件' }, { region: 'left' })
    }
  }
}
