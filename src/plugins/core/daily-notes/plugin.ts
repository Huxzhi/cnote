import type { App } from '../../../App.ts'
import { DailyNotesPlugin } from './dailyNotes.ts'

export default function register(app: App): void {
  app.registerPlugin(DailyNotesPlugin, { core: true, order: 130 })
}
