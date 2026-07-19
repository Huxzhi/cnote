import { Component } from './Component.ts'
import type { App } from '../App.ts'
import type { WorkspaceLeaf } from '../workspace/workspace.ts'
import { Menu } from './Menu.ts'
import { Pin, PinOff, SplitSquareHorizontal, X } from 'lucide'

/** Workspace 持久化并按 type 恢复，具体 View 自己解释 state。 */
export interface ViewState {
  type: string
  title: string
  state: unknown
}

/** 一个由 Workspace leaf 承载的页面实例。 */
export class View extends Component {
  /** 是否允许普通“打开文件”操作在当前 leaf 中切换内容。 */
  readonly navigation: boolean = false
  readonly leaf: WorkspaceLeaf
  /** 由 View 自己定义，Workspace 只负责将其挂入标签条。 */
  readonly tabEl: HTMLElement
  /** Obsidian 风格的视图根容器。 */
  readonly containerEl: HTMLElement
  private readonly tabTitleEl: HTMLElement

  constructor(leaf: WorkspaceLeaf) {
    super()
    this.leaf = leaf

    this.tabEl = document.createElement('div')
    this.tabEl.className = 'pane-tabs__tab'
    this.tabTitleEl = document.createElement('span')
    const closeBtn = document.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'pane-tabs__tab-close'
    closeBtn.textContent = '×'
    closeBtn.addEventListener('click', (event) => {
      event.stopPropagation()
      this.leaf.close()
    })
    this.tabEl.append(this.tabTitleEl, closeBtn)
    this.tabEl.addEventListener('click', () => this.leaf.setActive())
    this.tabEl.addEventListener('contextmenu', (event) => this.showTabMenu(event))

    this.containerEl = document.createElement('div')
    this.containerEl.className = 'workspace-view'
  }

  get app(): App {
    return this.leaf.app
  }

  /** 每次挂载时同步可能变化的标题和激活状态。 */
  updateTab(active: boolean): void {
    this.tabTitleEl.textContent = this.getDisplayText()
    this.tabEl.classList.toggle('pane-tabs__tab--active', active)
  }

  getDisplayText(): string {
    return this.leaf.getTitle()
  }

  /** 具体 View 可重写此钩子，向标签页右键菜单追加页面专属操作。 */
  protected onTabMenu(_menu: Menu): void {}

  private showTabMenu(event: MouseEvent): void {
    const menu = new Menu()
    menu.addItem((item) =>
      item
        .setTitle(this.leaf.isPinned() ? '取消固定' : '固定标签页')
        .setIcon(this.leaf.isPinned() ? PinOff : Pin)
        .onClick(() => this.leaf.setPinned(!this.leaf.isPinned())),
    )
    menu.addItem((item) =>
      item
        .setTitle('向右分屏')
        .setIcon(SplitSquareHorizontal)
        .onClick(() => this.leaf.split('right')),
    )
    this.onTabMenu(menu)
    menu.addSeparator()
    menu.addItem((item) =>
      item
        .setTitle('关闭其他页面')
        .setDisabled(!this.leaf.hasOtherTabs())
        .onClick(() => this.leaf.closeOtherTabs()),
    )
    menu.addItem((item) =>
      item
        .setTitle('关闭右侧页面')
        .setDisabled(!this.leaf.hasTabsToRight())
        .onClick(() => this.leaf.closeTabsToRight()),
    )
    menu.addItem((item) =>
      item
        .setTitle('关闭')
        .setIcon(X)
        .setWarning(true)
        .onClick(() => this.leaf.close()),
    )
    this.leaf.buildTabMenu(menu)
    menu.showAtMouseEvent(event)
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
