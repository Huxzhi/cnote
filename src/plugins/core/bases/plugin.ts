import type { App } from '../../../App.ts'
import { BasesPlugin } from './bases.ts'

export default function register(app: App): void {
  app.registerPlugin(BasesPlugin, { core: true, order: 30 })
}
