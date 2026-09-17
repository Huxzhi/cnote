import type { App } from '../../../App.ts'
import { SyncPlugin } from './syncPlugin.ts'

export default function register(app: App): void {
  app.registerPlugin(SyncPlugin, { core: true, order: 140, conditions: ['opfs'] })
}
