import type { App } from '../../App.ts'
import { TaskPlugin } from './taskPlugin.ts'

export default function register(app: App): void {
  app.registerPlugin(TaskPlugin, { order: 30 })
}
