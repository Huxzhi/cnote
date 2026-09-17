import type { App } from '../../../App.ts'
import { TagsPlugin } from './tags.ts'

export default function register(app: App): void {
  app.registerPlugin(TagsPlugin, { core: true, order: 100 })
}
