import type { App } from '../App.ts'
import type { Menu } from '../components/Menu.ts'
import type { ViewState } from '../components/View.ts'
import { View } from '../components/View.ts'
import type { Edge } from './model.ts'
import type { Workspace } from './workspace.ts'

/** View 与 Workspace 布局树之间的受限运行时桥。 */
export class WorkspaceLeaf {
  readonly id: string
  readonly workspace: Workspace
  private container: HTMLElement | null = null
  private viewInstance: View | null = null
  private navigationBack: ViewState[] = []
  private navigationForward: ViewState[] = []

  constructor(workspace: Workspace, id: string) {
    this.workspace = workspace
    this.id = id
  }

  get app(): App {
    return this.workspace.app
  }

  get containerEl(): HTMLElement {
    if (this.container) return this.container
    const container = document.createElement('div')
    container.className = 'workspace-leaf-content'
    container.dataset.leafId = this.id
    container.setAttribute('role', 'tabpanel')
    this.container = container
    return container
  }

  get view(): View | null {
    return this.viewInstance
  }

  /** 仅由 Workspace 管理 View 生命周期。 */
  setView(view: View | null): void {
    if (this.viewInstance === view &&
      (!this.container || (view ? this.container.firstChild === view.containerEl : !this.container.firstChild))) return
    this.viewInstance = view
    if (this.container) this.container.replaceChildren(
      ...(view ? [view.containerEl] : []),
    )
  }

  getViewType(): string | null {
    return this.workspace.getLeafById(this.id)?.view.type ?? null
  }

  getViewState(): ViewState | null {
    return this.workspace.getLeafById(this.id)?.view ?? null
  }

  getTitle(): string {
    return this.workspace.getLeafById(this.id)?.view.title ?? ''
  }

  setViewState(viewState: ViewState): void {
    this.workspace.updateLeafView(this.id, viewState)
  }

  /** 在当前 leaf 中打开新内容，并记录可前进/后退的文件历史。 */
  navigate(viewState: ViewState): void {
    const current = this.getViewState()
    if (current && sameViewState(current, viewState)) return
    if (current && filePathOfViewState(current) !== null) {
      this.navigationBack.push(current)
      if (this.navigationBack.length > 100) this.navigationBack.shift()
    }
    this.navigationForward = []
    this.setViewState(viewState)
  }

  canGoBack(): boolean {
    return this.navigationBack.length > 0
  }

  canGoForward(): boolean {
    return this.navigationForward.length > 0
  }

  goBack(): boolean {
    const previous = this.navigationBack.pop()
    const current = this.getViewState()
    if (!previous || !current) return false
    this.navigationForward.push(current)
    this.setViewState(previous)
    return true
  }

  goForward(): boolean {
    const next = this.navigationForward.pop()
    const current = this.getViewState()
    if (!next || !current) return false
    this.navigationBack.push(current)
    this.setViewState(next)
    return true
  }

  /** 保存当前 View 自己解释的数据，不改变 type 和 title。 */
  getViewData(): unknown {
    return this.workspace.getLeafById(this.id)?.view.state ?? null
  }

  setViewData(state: unknown): void {
    this.workspace.setLeafViewState(this.id, state)
  }

  setTitle(title: string): void {
    this.workspace.setLeafTitle(this.id, title)
  }

  getView(): View | null {
    return this.workspace.getViewOfLeaf(this.id)
  }

  setActive(): void {
    this.workspace.setActiveLeaf(this.id)
  }

  /** 显示当前 Leaf 所在标签组，但不抢走主编辑区的活动焦点。 */
  reveal(): Promise<void> {
    return this.workspace.revealLeaf(this.id)
  }

  close(): void {
    this.workspace.closeLeaf(this.id)
  }

  hasOtherTabs(): boolean {
    return this.workspace.getSiblingLeafIds(this.id).length > 1
  }

  closeOtherTabs(): void {
    this.workspace.closeOtherLeaves(this.id)
  }

  hasTabsToRight(): boolean {
    const ids = this.workspace.getSiblingLeafIds(this.id)
    return ids.indexOf(this.id) < ids.length - 1
  }

  closeTabsToRight(): void {
    this.workspace.closeLeavesToRight(this.id)
  }

  split(edge: Edge): void {
    this.workspace.splitLeafAtSelf(this.id, edge)
  }

  buildTabMenu(menu: Menu): void {
    this.workspace.buildTabMenu(menu, this.id)
  }

  canPreview(): boolean {
    return this.workspace.canPreviewLeaf(this.id)
  }

  isPreview(): boolean {
    return this.workspace.isLeafPreview(this.id)
  }

  setPreview(preview: boolean): Promise<void> {
    return this.workspace.setLeafPreview(this.id, preview)
  }

  getEphemeralState(): unknown {
    return this.workspace.getLeafEphemeralState(this.id)
  }

  setEphemeralState(state: unknown): void {
    this.workspace.setLeafEphemeralState(this.id, state)
  }

  isPinned(): boolean {
    return this.workspace.getLeafById(this.id)?.pinned ?? false
  }

  setPinned(pinned: boolean): void {
    this.workspace.setLeafPinned(this.id, pinned)
  }

  getGroup(): string | null {
    return this.workspace.getLeafById(this.id)?.group ?? null
  }

  setGroup(group: string | null): void {
    this.workspace.setLeafGroup(this.id, group)
  }

  openFile(path: string): Promise<void> {
    return this.workspace.openFile(path, this).then(() => undefined)
  }

  detach(): void {
    this.workspace.closeLeaf(this.id)
  }
}

export function filePathOfViewState(viewState: ViewState): string | null {
  const state = viewState.state
  if (!state || typeof state !== 'object') return null
  const path = (state as { path?: unknown }).path
  return typeof path === 'string' && path !== '' ? path : null
}

function sameViewState(left: ViewState, right: ViewState): boolean {
  return (
    left.type === right.type &&
    filePathOfViewState(left) === filePathOfViewState(right)
  )
}
