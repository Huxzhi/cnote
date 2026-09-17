import type { App } from '../../App.ts'
import { CalendarPlugin } from './calendar.ts'

export default function register(app: App): void {
  app.registerPlugin(CalendarPlugin, { order: 20 })
}
