import type { App } from '../../App.ts'
import { ExcalidrawPlugin } from './excalidrawPlugin.ts'

export default function register(app: App): void {
  app.registerPlugin(ExcalidrawPlugin, { core: true, order: 110 })
}
