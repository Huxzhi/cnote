import { Component } from './Component.ts'
import type { App } from '../App.ts'
import type { WorkspaceLeaf } from '../workspace/workspace.ts'
import { Menu } from './Menu.ts'

/** Workspace 持久化并按 type 恢复，具体 View 自己解释 state。 */
export interface ViewState {
  type: string
  title: string
  state: unknown
}

export type ViewCachePolicy = 'keep-alive' | 'lru' | 'destroy-on-deactivate'

/** 一个由 Workspace leaf 承载的页面实例。 */
export class View extends Component {
  /** 是否允许普通“打开文件”操作在当前 leaf 中切换内容。 */
  readonly navigation: boolean = false
  readonly leaf: WorkspaceLeaf
  /** Obsidian 风格的视图根容器。 */
  readonly containerEl: HTMLElement

  constructor(leaf: WorkspaceLeaf) {
    super()
    this.leaf = leaf

    this.containerEl = document.createElement('div')
    this.containerEl.className = 'workspace-view'
  }

  get app(): App {
    return this.leaf.app
  }

  getDisplayText(): string {
    return this.leaf.getTitle()
  }

  /** 具体 View 可重写此钩子，向标签页右键菜单追加页面专属操作。 */
  protected onTabMenu(_menu: Menu): void {}

  /** Workspace 渲染标签菜单时调用；不会为了菜单主动创建 Deferred View。 */
  populateTabMenu(menu: Menu): void {
    this.onTabMenu(menu)
  }

  /**
   * 静态工具视图默认常驻；可导航/文件视图默认参加 LRU。
   * 重量级视图可以重写为 destroy-on-deactivate。
   */
  getCachePolicy(): ViewCachePolicy {
    return this.navigation ? 'lru' : 'keep-alive'
  }

  /** 返回由具体 View 解释的可持久化页面配置。 */
  getState(): unknown {
    return null
  }

  /** 恢复由 getState() 生成的页面配置。 */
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
