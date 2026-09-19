import { Pencil } from 'lucide'
import { Notice } from '../../components/Notice.ts'
import type { Menu } from '../../components/Menu.ts'
import {
  dirname,
  findAvailableName,
  isUserVaultPath,
  joinPath,
  type VaultEntry,
  withDefaultExtension,
} from '../../vault/adapters/VaultAdapter.ts'
import { Plugin } from '../plugins.ts'

const EMPTY_EXCALIDRAW_SCENE = `${JSON.stringify({
  type: 'excalidraw',
  version: 2,
  source: 'cnote',
  elements: [],
  appState: {},
  files: {},
}, null, 2)}\n`

export class ExcalidrawPlugin extends Plugin {
  static manifest = {
    version: '1.0.0', apiVersion: 1, execution: 'host',
    permissions: ["metadata.read","vault.read","ui.views","ui.commands","vault.write"],
    vaultPaths: ['**'],

    id: 'excalidraw',
    name: 'Excalidraw',
    description: '渲染和编辑 Excalidraw 绘图文件。',
    // 该依赖体积很大，首次使用时由用户在设置中启用，避免默认下载。
    defaultEnabled: false,
  }

  async onload(): Promise<void> {
    // Excalidraw 依赖浏览器环境，延迟到插件加载时再引入。
    const { ExcalidrawView } = await import('./excalidrawView.ts')
    this.registerView('excalidraw', (leaf) => new ExcalidrawView(leaf))
    this.registerFileViewType('excalidraw', 'excalidraw')
    this.registerFileViewType('excalidraw.md', 'excalidraw')
    this.addCommand({
      id: 'create',
      name: '新建 Excalidraw 文件',
      callback: () => this.createExcalidraw(),
    })
    this.register(
      this.app.workspace.on('file-menu', (menu, entry) => {
        addExcalidrawCreateMenuItem(
          menu,
          entry,
          (dir) => this.createExcalidraw(dir),
        )
      }),
    )
  }

  private async createExcalidraw(dir = ''): Promise<void> {
    const defaultName = findAvailableName(
      '新建 Excalidraw.excalidraw',
      (name) => this.app.vault.getEntry(joinPath(dir, name)) !== null,
    )
    const input = window.prompt('输入 Excalidraw 文件名', defaultName)?.trim()
    if (!input) return
    const path = joinPath(dir, withDefaultExtension(input, 'excalidraw'))
    if (!isUserVaultPath(path) || path.startsWith('/')) {
      new Notice(`Excalidraw 文件路径无效：${path}`)
      return
    }
    if (this.app.vault.getEntry(path)) {
      new Notice(`文件已存在：${path}`)
      return
    }
    try {
      await this.app.fileManager.createFile(path, EMPTY_EXCALIDRAW_SCENE)
      await this.app.workspace.openFile(path)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      new Notice(`新建 Excalidraw 失败：${detail}`)
    }
  }
}

export function addExcalidrawCreateMenuItem(
  menu: Menu,
  entry: VaultEntry,
  create: (dir: string) => void | Promise<void>,
): void {
  const dir = entry.kind === 'folder' ? entry.path : dirname(entry.path)
  menu.addItem((item) =>
    item
      .setTitle('新建 Excalidraw')
      .setIcon(Pencil)
      .onClick(() => create(dir)),
  )
}
