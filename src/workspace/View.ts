import { Component } from '../events.ts'
import type { WorkspaceLeaf } from './workspace.ts'

/** 一个由 Workspace leaf 承载的页面实例。 */
export class View extends Component {
  readonly leaf: WorkspaceLeaf
  /** Obsidian 风格的视图根容器。 */
  readonly containerEl: HTMLElement
  /** @deprecated 使用 containerEl；保留给现有视图兼容。 */
  readonly el: HTMLElement

  constructor(leaf: WorkspaceLeaf) {
    super()
    this.leaf = leaf
    this.containerEl = document.createElement('div')
    this.containerEl.className = 'workspace-view'
    this.el = this.containerEl
  }

  setState(_state: unknown): void {}

  onOpen(): void {}

  onClose(): void {}

  onActivate(): void {}

  onDeactivate(): void {}

  destroy(): void {
    try {
      this.onClose()
    } finally {
      this.unload()
    }
  }
}
