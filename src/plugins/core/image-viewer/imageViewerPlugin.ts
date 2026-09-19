import { Plugin } from '../../plugins.ts'
import {
  ImageView,
  IMAGE_EXTENSIONS,
} from './imageViewer.ts'

export class ImageViewerPlugin extends Plugin {
  static manifest = {
    version: '1.0.0', apiVersion: 1, execution: 'host',
    permissions: ["metadata.read","vault.read","ui.views","ui.commands"],
    vaultPaths: ['**'],

    id: 'image-viewer',
    name: '图片预览',
    description: '使用浏览器原生图片能力预览常见图片文件。',
  }

  onload(): void {
    this.registerView('image', (leaf) => new ImageView(leaf))
    for (const ext of IMAGE_EXTENSIONS) this.registerFileViewType(ext, 'image')
  }
}
