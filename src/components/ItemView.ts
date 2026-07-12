import { View } from './View.ts'

/** Workspace 中可作为独立 tab、分屏或侧栏项目展示的页面。 */
export abstract class ItemView extends View {
  abstract getViewType(): string

  override getDisplayText(): string {
    return this.leaf.getTitle()
  }

  getIcon(): string | null {
    return null
  }
}
