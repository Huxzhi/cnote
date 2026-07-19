import { View } from './View.ts'
import type { WorkspaceLeaf } from '../workspace/workspace.ts'

/** 带标准内容区域的通用工作区视图，不要求绑定文件或支持保存。 */
export abstract class ItemView extends View {
  readonly contentEl: HTMLElement

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.containerEl.className = 'workspace-view workspace-item-view'
    this.contentEl = document.createElement('div')
    this.contentEl.className = 'workspace-view-content'
    this.containerEl.appendChild(this.contentEl)
  }

  abstract getViewType(): string

  override getDisplayText(): string {
    return this.leaf.getTitle()
  }

  getIcon(): string | null {
    return null
  }
}
