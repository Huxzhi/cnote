import { Database } from 'lucide'
import { Notice } from '../../../components/Notice.ts'
import {
  dirname,
  findAvailableName,
  isUserVaultPath,
  joinPath,
  withDefaultExtension,
} from '../../../vault/adapters/VaultAdapter.ts'
import { Plugin } from '../../plugins.ts'
import { BaseView } from './baseView.ts'
import { createBaseCodeBlockExtension } from './baseCodeBlockExtension.ts'

export class BasesPlugin extends Plugin {
  static manifest = {
    version: '1.0.0', apiVersion: 1, execution: 'host',
    permissions: ["metadata.read","vault.read","ui.views","ui.commands","vault.write","editor.extension"],
    vaultPaths: ['**'],
    dependencies: { 'markdown-editor': '^1.0.0' },

    id: 'bases',
    name: 'Bases',
    description: '基于文件 metadata 的数据库列表与表格视图。',
  }

  onload(): void {
    this.registerView(
      'base',
      (leaf) => new BaseView(leaf),
      Database,
    )
    this.registerFileViewType('base', 'base')
    this.registerEditorExtension(
      'code-block',
      (context) =>
        createBaseCodeBlockExtension({
          metadata: context.app.metadataCache,
          openFile: context.openFile,
          sourcePath: context.sourcePath,
          previewOnly: context.previewOnly,
        }),
      { scope: 'both', order: 200 },
    )
    this.addCommand({
      id: 'create',
      name: '新建 Base 文件',
      callback: () => this.createBase(),
    })
    this.register(
      this.app.workspace.on('file-menu', (menu, entry) => {
        const dir = entry.kind === 'folder' ? entry.path : dirname(entry.path)
        menu.addItem((item) =>
          item
            .setTitle('新建 Base')
            .setIcon(Database)
            .onClick(() => this.createBase(dir)),
        )
      }),
    )
  }

  private async createBase(dir = ''): Promise<void> {
    const defaultName = findAvailableName('新建 Base.base', (name) =>
      this.app.vault.getEntry(joinPath(dir, name)) !== null)
    const input = window.prompt('输入 Base 文件名', defaultName)?.trim()
    if (!input) return
    const path = joinPath(dir, withDefaultExtension(input, 'base'))
    if (!isUserVaultPath(path) || path.startsWith('/')) {
      new Notice(`Base 文件路径无效：${path}`)
      return
    }
    if (this.app.vault.getEntry(path)) {
      new Notice(`文件已存在：${path}`)
      return
    }
    try {
      await this.app.fileManager.createFile(
        path,
        'views:\n  - type: table\n    name: Table\n    order:\n      - file.name\n',
      )
      await this.app.workspace.openFile(path)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      new Notice(`新建 Base 失败：${detail}`)
    }
  }
}
