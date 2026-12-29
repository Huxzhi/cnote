import type { App } from '../../App.ts'
import { EditingToolbarPlugin } from './editingToolbarPlugin.ts'

export default function register(app: App): void {
  app.registerPlugin(EditingToolbarPlugin, { order: 45 })
}
