import type { App } from '../../App.ts'
import { GlobalGraphPlugin } from './globalGraphPlugin.ts'

export default function register(app: App): void {
  app.registerPlugin(GlobalGraphPlugin, { order: 50 })
}
