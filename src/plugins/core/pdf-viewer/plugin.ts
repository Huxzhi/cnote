import type { App } from '../../../App.ts'
import { PdfViewerPlugin } from './pdfViewerPlugin.ts'

export default function register(app: App): void {
  app.registerPlugin(PdfViewerPlugin, { core: true, order: 80 })
}
