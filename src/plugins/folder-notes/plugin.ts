import type { App } from '../../App.ts'
import { FolderNotesPlugin } from './folderNotesPlugin.ts'

export default function register(app: App): void {
  app.registerPlugin(FolderNotesPlugin, { order: 41 })
}
