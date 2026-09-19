import { LayoutDashboard } from 'lucide'
import { Notice } from '../../../components/Notice.ts'
import {
  dirname,
  findAvailableName,
  isUserVaultPath,
  joinPath,
  withDefaultExtension,
} from '../../../vault/adapters/VaultAdapter.ts'
import { Plugin } from '../../plugins.ts'
import { CanvasView } from './canvasView.ts'

export class CanvasPlugin extends Plugin {
  static manifest = {
    version: '1.0.0', apiVersion: 1, execution: 'host',
    permissions: ["metadata.read","vault.read","ui.views","ui.commands","vault.write"],
    vaultPaths: ['**'],

    id: 'canvas',
    name: 'Canvas',
    description: '打开并编辑兼容 Obsidian 的 JSON Canvas 文件。',
  }

  onload(): void {
    this.registerView(
      'canvas',
      (leaf) => new CanvasView(leaf),
      LayoutDashboard,
    )
    this.registerFileViewType('canvas', 'canvas')
    this.addCommand({
      id: 'create',
      name: '新建 Canvas 文件',
      callback: () => this.createCanvas(),
    })
    this.register(
      this.app.workspace.on('file-menu', (menu, entry) => {
        const dir = entry.kind === 'folder' ? entry.path : dirname(entry.path)
        menu.addItem((item) =>
          item
            .setTitle('新建 Canvas')
            .setIcon(LayoutDashboard)
            .onClick(() => this.createCanvas(dir)),
        )
      }),
    )
  }

  private async createCanvas(dir = ''): Promise<void> {
    const defaultName = findAvailableName('新建 Canvas.canvas', (name) =>
      this.app.vault.getEntry(joinPath(dir, name)) !== null)
    const input = window.prompt('输入 Canvas 文件名', defaultName)?.trim()
    if (!input) return
    const path = joinPath(dir, withDefaultExtension(input, 'canvas'))
    if (!isUserVaultPath(path) || path.startsWith('/')) {
      new Notice(`Canvas 文件路径无效：${path}`)
      return
    }
    if (this.app.vault.getEntry(path)) {
      new Notice(`文件已存在：${path}`)
      return
    }
    try {
      await this.app.fileManager.createFile(
        path,
        '{\n  "nodes": [],\n  "edges": []\n}\n',
      )
      await this.app.workspace.openFile(path)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      new Notice(`新建 Canvas 失败：${detail}`)
    }
  }
}
