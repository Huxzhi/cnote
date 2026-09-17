import type { App } from '../../../App.ts'
import { ImageViewerPlugin } from './imageViewerPlugin.ts'

export default function register(app: App): void {
  app.registerPlugin(ImageViewerPlugin, { core: true, order: 70 })
}
