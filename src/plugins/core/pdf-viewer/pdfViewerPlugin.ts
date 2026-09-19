import { Plugin } from '../../plugins.ts'
import { PdfView } from './pdfViewer.ts'

export class PdfViewerPlugin extends Plugin {
  static manifest = {
    version: '1.0.0', apiVersion: 1, execution: 'host',
    permissions: ["metadata.read","vault.read","ui.views","ui.commands"],
    vaultPaths: ['**'],

    id: 'pdf-viewer',
    name: 'PDF 预览',
    description: '使用浏览器内置 PDF 阅读器预览 Vault 中的 PDF 文件。',
  }

  onload(): void {
    this.registerView('pdf', (leaf) => new PdfView(leaf))
    this.registerFileViewType('pdf', 'pdf')
  }
}
