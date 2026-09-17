import type { App } from '../../../App.ts'
import { FileExplorerPlugin } from './fileExplorer.ts'

export default function register(app: App): void {
  app.registerPlugin(FileExplorerPlugin, { core: true, order: 60 })
}
