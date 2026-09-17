import type { App } from '../../../App.ts'
import { SearchPlugin } from './search.ts'

export default function register(app: App): void {
  app.registerPlugin(SearchPlugin, { core: true, order: 90 })
}
