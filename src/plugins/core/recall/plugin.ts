import type { App } from '../../../App.ts'
import { RecallPlugin } from './recall.ts'

export default function register(app: App): void {
  app.registerPlugin(RecallPlugin, { core: true, order: 20 })
}
