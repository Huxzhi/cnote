import type { App } from '../../App.ts'
import { ProjectPlugin } from './projectPlugin.ts'

export default function register(app: App): void {
  app.registerPlugin(ProjectPlugin, { order: 40 })
}
