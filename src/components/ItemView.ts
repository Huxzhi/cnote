import { View } from './View.ts'

/** 可编辑且需要落盘的 View。 */
export abstract class ItemView extends View {
  abstract getViewType(): string
  abstract save(): void | Promise<void>

  override getDisplayText(): string {
    return this.leaf.getTitle()
  }

  getIcon(): string | null {
    return null
  }
}
