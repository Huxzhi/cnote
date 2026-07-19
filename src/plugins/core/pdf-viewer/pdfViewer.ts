import { FileView } from '../../../components/FileView.ts'
import type { WorkspaceLeaf } from '../../../workspace/workspace.ts'

/** 使用浏览器内置 PDF 阅读器展示 Vault 中的 PDF 文件。 */
export class PdfView extends FileView {
  private readonly frame: HTMLIFrameElement
  private objectUrl: string | null = null
  private pdfLoadVersion = 0

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.contentEl.className = 'workspace-view-content pdf-viewer'
    this.frame = document.createElement('iframe')
    this.frame.className = 'pdf-viewer__frame'
    this.frame.title = 'PDF 预览'
    this.contentEl.appendChild(this.frame)
  }

  getViewType(): string {
    return 'pdf'
  }

  protected async onLoadFile(file: string): Promise<void> {
    const version = ++this.pdfLoadVersion
    const vault = this.app.getVault()
    if (!vault) {
      this.showMessage('尚未打开文件夹')
      return
    }
    try {
      const bytes = await vault.readBinary(file)
      if (version !== this.pdfLoadVersion || this.file !== file) return
      this.clearObjectUrl()
      this.objectUrl = URL.createObjectURL(
        new Blob([toArrayBuffer(bytes)], { type: 'application/pdf' }),
      )
      this.frame.src = this.objectUrl
      this.frame.title = file
      delete this.contentEl.dataset.message
    } catch {
      if (version === this.pdfLoadVersion) this.showMessage(`无法打开 PDF: ${file}`)
    }
  }

  protected override onFileError(message: string): void {
    this.showMessage(message)
  }

  override onClose(): void {
    this.pdfLoadVersion++
    this.clearObjectUrl()
    super.onClose()
  }

  private showMessage(message: string): void {
    this.clearObjectUrl()
    this.frame.removeAttribute('src')
    this.contentEl.dataset.message = message
  }

  private clearObjectUrl(): void {
    if (!this.objectUrl) return
    URL.revokeObjectURL(this.objectUrl)
    this.objectUrl = null
  }
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buffer).set(bytes)
  return buffer
}
