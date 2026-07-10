import { Plugin } from '../../plugins.ts'
import {
  createImageViewerView,
  IMAGE_EXTENSIONS,
} from './imageViewer.ts'

export class ImageViewerPlugin extends Plugin {
  static manifest = {
    id: 'image-viewer',
    name: '图片预览',
    description: '使用浏览器原生图片能力预览常见图片文件。',
  }

  onload(): void {
    this.registerView(
      'image',
      createImageViewerView({
        getVault: () => this.app.getVault(),
      }),
    )
    for (const ext of IMAGE_EXTENSIONS) this.registerFileViewType(ext, 'image')
  }
}
