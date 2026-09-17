import type { App } from '../../../App.ts'
import { CanvasPlugin } from './canvas.ts'

export default function register(app: App): void {
  app.registerPlugin(CanvasPlugin, { core: true, order: 40 })
}
