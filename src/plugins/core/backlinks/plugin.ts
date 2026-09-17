import type { App } from '../../../App.ts'
import { BacklinksPlugin } from './backlinks.ts'

export default function register(app: App): void {
  app.registerPlugin(BacklinksPlugin, { core: true, order: 50 })
}
