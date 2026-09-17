import type { App } from '../../App.ts'
import { RecentFilesPlugin } from './recentFiles.ts'

export default function register(app: App): void {
  app.registerPlugin(RecentFilesPlugin, { order: 10 })
}
