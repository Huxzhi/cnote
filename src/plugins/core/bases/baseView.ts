import { FileView } from '../../../components/FileView.ts'
import type { WorkspaceLeaf } from '../../../workspace/workspace.ts'
import { renderBase } from './baseRenderer.ts'

export class BaseView extends FileView {
  private source = ''
  private loadRevision = 0

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.contentEl.className = 'workspace-view-content base-file-view'
    const refresh = () => this.render()
    this.register(this.app.metadataCache.on('changed', refresh))
    this.register(this.app.metadataCache.on('deleted', refresh))
    this.register(this.app.metadataCache.on('resolved', refresh))

    const vault = this.app.getVault()
    if (vault) {
      this.register(
        vault.on('modify', (path) => {
          if (path === this.file) void this.onLoadFile(path)
        }),
      )
    }
  }

  getViewType(): string {
    return 'base'
  }

  protected async onLoadFile(file: string): Promise<void> {
    const vault = this.app.getVault()
    const revision = ++this.loadRevision
    if (!vault) {
      this.showMessage('尚未打开文件夹')
      return
    }
    try {
      const source = await vault.read(file)
      if (revision !== this.loadRevision || this.file !== file) return
      this.source = source
      this.render()
    } catch {
      if (revision === this.loadRevision)
        this.showMessage(`无法打开 Base: ${file}`)
    }
  }

  protected override onFileError(message: string): void {
    this.showMessage(message)
  }

  override onClose(): void {
    this.loadRevision++
    super.onClose()
  }

  private render(): void {
    if (!this.file) return
    renderBase(this.contentEl, {
      source: this.source,
      metadata: this.app.metadataCache,
      openFile: async (path) => {
        await this.app.workspace.openLinkText(path)
      },
      sourcePath: this.file,
    })
  }

  private showMessage(message: string): void {
    this.contentEl.replaceChildren()
    const element = document.createElement('div')
    element.className = 'base-renderer__message base-renderer__message--error'
    element.textContent = message
    this.contentEl.appendChild(element)
  }
}
