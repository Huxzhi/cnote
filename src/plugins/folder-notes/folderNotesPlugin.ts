import { Folder } from 'lucide'
import { EditableFileView } from '../../components/FileView.ts'
import { Notice } from '../../components/Notice.ts'
import { Plugin } from '../plugins.ts'
import { folderNotePath, makeProjectFolder } from './projectNote.ts'

export class FolderNotesPlugin extends Plugin {
  static manifest = {
    id: 'folder-notes', name: '文件夹笔记',
    description: '点击文件夹打开同名笔记，并通过右键菜单设为项目文件夹。',
    version: '1.0.0', apiVersion: 1, execution: 'host',
    permissions: ['vault.read', 'vault.write', 'ui.views', 'ui.commands'],
    vaultPaths: ['**'],
  }

  onload(): void {
    this.register(this.app.workspace.on('folder-open', request => {
      if (request.handled) return
      const path = folderNotePath(request.path)
      if (this.app.vault.getEntry(path)?.kind !== 'file') return
      request.handled = true
      void this.app.workspace.openFile(path).catch(error => new Notice(`打开文件夹笔记失败：${String(error)}`))
    }))
    this.register(this.app.workspace.on('file-menu', (menu, entry) => {
      if (entry.kind !== 'folder') return
      menu.addItem(item => item.setTitle('设为项目文件夹').setIcon(Folder)
        .onClick(() => this.makeProject(entry.path)))
    }))
  }

  private readonly creating = new Set<string>()

  private async makeProject(folder: string): Promise<void> {
    if (this.creating.has(folder)) return
    this.creating.add(folder)
    try {
      const path = folderNotePath(folder)
      const unsafe = this.app.workspace.listViewInstances().some(view =>
        view instanceof EditableFileView && view.file === path && !view.canReplaceContent())
      if (unsafe) throw new Error('同名笔记有未保存修改或保存冲突，请先处理后重试')
      await makeProjectFolder(this.app.vault, folder)
      await this.app.workspace.openFile(path)
    } catch (error) {
      new Notice(`设置项目文件夹失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      this.creating.delete(folder)
    }
  }
}
