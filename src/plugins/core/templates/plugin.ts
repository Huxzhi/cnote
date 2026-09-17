import type { App } from '../../../App.ts'
import { TemplatesPlugin } from './templates.ts'

export default function register(app: App): void {
  app.registerPlugin(TemplatesPlugin, { core: true, order: 120 })
}
