import type { App } from '../../../App.ts'
import { MarkdownEditorPlugin } from './markdownEditor.ts'

export default function register(app: App): void {
  app.registerPlugin(MarkdownEditorPlugin, { core: true, order: 10 })
}
