import type { IconNode } from 'lucide'
import type { App } from '../App.ts'
import {
  EditableFileView,
  FileView,
} from '../components/FileView.ts'
import type { Menu } from '../components/Menu.ts'
import type { ViewCachePolicy, ViewState } from '../components/View.ts'
import { View } from '../components/View.ts'
import { Notice } from '../components/Notice.ts'
import { Events } from '../events.ts'
import { basename, type VaultEntry } from '../vault/adapters/VaultAdapter.ts'
import {
  activateTab,
  activateWorkspaceState,
  addWorkspaceState,
  clamp,
  collectActiveLeafIds,
  collectLeaves,
  createLeaf,
  createPlaceholderTabs,
  findFirstTabs,
  findLeaf,
  findLeafOwner,
  findTabsNode,
  getActiveWorkspace,
  insertLeafIntoTabs,
  loadState,
  PLACEHOLDER_VIEW_TYPE,
  removeLeaf,
  removeWorkspaceState,
  reorderTab,
  resizeSplit,
  SIDEBAR_COLLAPSE_THRESHOLD,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  STORAGE_KEY,
  splitTabs,
  updateLeaf,
  updateLeafMeta,
  type CreateLeafOptions,
  type CreateLeafTarget,
  type Edge,
  type LayoutChange,
  type LayoutPart,
  type LeafNode,
  type RegionKind,
  type RegionState,
  type RootState,
  type SidebarKind,
  type StorageLike,
  type TabsNode,
} from './model.ts'
import { WorkspaceLeaf } from './runtime.ts'

export type ViewFactory = (leaf: WorkspaceLeaf) => View

export interface RibbonAction {
  id: string
  title: string
  icon: IconNode
  /** 默认添加到顶部；底部区域中，越早添加的 action 越靠下。 */
  position?: 'top' | 'bottom'
  onClick: () => void
}

export type WorkspaceEvents = {
  'active-leaf-change': (leaf: WorkspaceLeaf | null) => void
  'file-open': (path: string, leaf: WorkspaceLeaf) => void
  'tab-menu-mode': (menu: Menu, leaf: WorkspaceLeaf) => void
  'tab-menu': (menu: Menu, leaf: WorkspaceLeaf) => void
  'file-menu': (menu: Menu, entry: VaultEntry) => void
  'folder-open': (request: { path: string; handled: boolean }) => void
  'file-view-registry-change': () => void
  'layout-change': (change: LayoutChange) => void
}

export type LeafTarget = boolean | 'tab' | 'split'
export type FileOpenTarget = LeafTarget | WorkspaceLeaf | CreateLeafTarget
export type ViewRuntimeState = 'deferred' | 'active' | 'cached'

const REGION_KINDS: RegionKind[] = ['left', 'main', 'right']
const WORKSPACE_SAVE_DELAY = 300
const WORKSPACE_SAVE_STATUS_DURATION = 1800
let nextEmbeddedFileViewId = 0

export class Workspace extends Events<WorkspaceEvents> {
  private appInstance: App | null = null
  private storage: StorageLike
  private root: RootState
  private factories = new Map<string, ViewFactory>()
  private viewIcons = new Map<string, IconNode>()
  private fileViewTypes = new Map<string, string>()
  private leaves = new Map<string, WorkspaceLeaf>()
  private activeViewIds = new Set<string>()
  private viewLastActive = new Map<string, number>()
  private viewLastFocused = new Map<string, number>()
  private viewFocusSequence = 0
  private viewAccessSequence = 0
  private cachedViewLimit = 8
  private lastActiveTabs: Record<RegionKind, string | null> = {
    left: null,
    main: null,
    right: null,
  }
  private statusText = { left: '', save: '', right: '' }
  private ribbonActions: RibbonAction[] = []
  private activeLeafId: string | null = null
  private layoutReadyCallbacks = new Set<() => void>()
  private ephemeralStates = new Map<string, unknown>()
  private persistedLayout: string
  private saveRevision = 0
  private savedRevision = 0
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private saveStatusTimer: ReturnType<typeof setTimeout> | null = null
  private savePromise: Promise<boolean> | null = null
  layoutReady = false

  constructor(storage: StorageLike) {
    super()
    this.storage = storage
    this.root = loadState(storage)
    this.persistedLayout = serializeLayout(this.root) ?? ''
    this.activeLeafId = this.findInitialActiveLeafId()
  }

  get app(): App {
    if (!this.appInstance) throw new Error('Workspace 尚未挂载到 App')
    return this.appInstance
  }

  /** App 创建运行服务时注入；同一个 Workspace 不可跨 App 复用。 */
  attachApp(app: App): void {
    if (this.appInstance && this.appInstance !== app)
      throw new Error('Workspace 已挂载到其他 App')
    this.appInstance = app
  }

  /** 最近获得用户焦点的唯一 leaf，区别于各分屏中同时可见的活动 tab。 */
  get activeLeaf(): WorkspaceLeaf | null {
    const id = this.activeLeafId
    if (!id || !this.getLeafById(id)) return null
    return this.getOrCreateRuntimeLeaf(id)
  }

  // ----- 视图注册表 -----

  registerView(type: string, factory: ViewFactory, icon?: IconNode): void {
    if (this.factories.has(type)) {
      throw new Error(`View type "${type}" already registered`)
    }
    this.factories.set(type, factory)
    if (icon) this.viewIcons.set(type, icon)
    this.trigger('file-view-registry-change')
    // 首次挂载前这只更新注册表；挂载后则重渲染可能存在的占位内容。
    this.commit(false)
  }

  /** 读取标签栏图标；只访问注册信息，不会提前创建 View 实例。 */
  getViewIcon(type: string): IconNode | null {
    return this.viewIcons.get(type) ?? null
  }

  /** 注册文件扩展名对应的 Workspace View；优先匹配最长的复合扩展名。 */
  registerFileViewType(extension: string, viewType: string): () => void {
    const key = normalizeExtension(extension)
    if (this.fileViewTypes.has(key)) {
      throw new Error(`File extension "${key}" already registered`)
    }
    this.fileViewTypes.set(key, viewType)
    this.trigger('file-view-registry-change')
    return () => {
      if (this.fileViewTypes.get(key) === viewType) {
        this.fileViewTypes.delete(key)
        this.trigger('file-view-registry-change')
      }
    }
  }

  getRegisteredFileViewType(path: string): string | null {
    const name = basename(path).toLowerCase()
    let bestMatch = ''
    let viewType: string | null = null
    for (const [extension, type] of this.fileViewTypes) {
      if (
        extension.length <= bestMatch.length ||
        !name.endsWith(`.${extension}`)
      ) continue
      bestMatch = extension
      viewType = type
    }
    return viewType
  }

  getFileViewType(path: string): string {
    return this.getRegisteredFileViewType(path) ?? 'markdown'
  }

  /** 返回确实具有 FileView 展示页的已注册文件类型。 */
  getFileDisplayViewType(path: string): string | null {
    const viewType = this.getRegisteredFileViewType(path)
    return viewType && this.factories.has(viewType) ? viewType : null
  }

  /** 为 Markdown 嵌入创建一个不进入布局树的临时 FileView。 */
  createFileView(
    path: string,
    requestLayout: () => void,
  ): FileView | null {
    const viewType = this.getRegisteredFileViewType(path)
    const factory = viewType ? this.factories.get(viewType) : null
    if (!factory) return null
    const leaf = new WorkspaceLeaf(
      this,
      `embedded-file-view-${++nextEmbeddedFileViewId}`,
    )
    const view = factory(leaf)
    if (!(view instanceof FileView)) {
      view.destroy()
      return null
    }
    leaf.setView(view)
    view.setRequestLayout(requestLayout)
    try {
      view.setState({ path, mode: 'view', embedded: true })
      view.onOpen()
      return view
    } catch (error) {
      view.destroy()
      throw error
    }
  }

  /** 注销视图类型：销毁该类型的所有实例，对应 leaf 退回占位；未注册则静默 */
  unregisterView(type: string): void {
    if (this.deferUnsafeViews(() => this.unregisterView(type), this.listViewInstances().filter(view => view.leaf.getViewState()?.type === type))) return
    if (!this.factories.delete(type)) return
    this.viewIcons.delete(type)
    this.trigger('file-view-registry-change')
    for (const leafId of [...this.leaves.keys()]) {
      if (this.getLeafById(leafId)?.view.type === type)
        this.destroyInstance(leafId)
    }
    this.commit(true)
  }

  /** 添加 ribbon 动作；返回移除函数。重复 id 抛错 */
  addRibbonAction(action: RibbonAction): () => void {
    if (this.ribbonActions.some((a) => a.id === action.id)) {
      throw new Error(`Ribbon action "${action.id}" already exists`)
    }
    this.ribbonActions.push(action)
    this.commit(false, ['ribbon'])
    return () => {
      const index = this.ribbonActions.indexOf(action)
      if (index === -1) return
      this.ribbonActions.splice(index, 1)
      this.commit(false, ['ribbon'])
    }

  }

  getRibbonActions(): readonly RibbonAction[] {
    return this.ribbonActions
  }

  // 懒创建：leaf 首次被渲染为活动 tab 时由视图层调用。返回 null 表示该
  // 类型未注册（视图层据此渲染占位内容）。
  getOrCreateViewInstance(leafId: string): View | null {
    const leaf = this.getOrCreateRuntimeLeaf(leafId)
    if (!leaf) return null
    const existing = leaf.view
    if (existing) {
      if (this.isLeafActive(leafId)) this.touchView(leafId)
      return existing
    }
    const leafNode = this.getLeafById(leafId)
    if (!leafNode) return null
    const factory = this.factories.get(leafNode.view.type)
    if (!factory) return null
    const instance = factory(leaf)
    leaf.setView(instance)
    instance.setState(leafNode.view.state)
    instance.onOpen()
    this.touchView(leafId)
    this.activateInstance(leafId, instance)
    return instance
  }

  private snapshotViewState(leafId: string): void {
    const instance = this.leaves.get(leafId)?.view
    const kind = this.findLeafRegion(leafId)
    if (!instance || !kind) return
    if (instance.getState === View.prototype.getState) return
    try {
      const ws = getActiveWorkspace(this.root)
      ws[kind].root = updateLeaf(ws[kind].root, leafId, {
        state: instance.getState(),
      })
    } catch (error) {
      console.error(`View "${leafId}" state snapshot failed:`, error)
    }
  }

  private destroyInstance(leafId: string, snapshot = true): void {
    const leaf = this.leaves.get(leafId)
    const instance = leaf?.view
    if (!instance) return
    if (instance instanceof EditableFileView && !instance.canReplaceContent())
      throw new Error('不能销毁尚未保存或存在冲突的笔记')
    if (snapshot) this.snapshotViewState(leafId)
    if (this.activeViewIds.delete(leafId)) instance.onDeactivate()
    instance.destroy()
    leaf?.setView(null)
    this.viewLastActive.delete(leafId)
  }

  getOrCreateRuntimeLeaf(leafId: string): WorkspaceLeaf | null {
    if (!this.getLeafById(leafId)) return null
    const existing = this.leaves.get(leafId)
    if (existing) return existing
    const leaf = new WorkspaceLeaf(this, leafId)
    this.leaves.set(leafId, leaf)
    return leaf
  }

  // ----- 查找 -----

  /** 按持久化 ID 查询布局模型。 */
  getLeafById(leafId: string): LeafNode | null {
    for (const kind of REGION_KINDS) {
      const found = findLeaf(getActiveWorkspace(this.root)[kind].root, leafId)
      if (found) return found
    }
    return null
  }

  /**
   * 获取一个运行时 leaf。false 只复用未固定且可导航的活动 leaf；
   * true/'tab' 新建标签；'split' 在主区活动组旁新建分屏。
   */
  getLeaf(newLeaf: LeafTarget = false): WorkspaceLeaf {
    const activeLeaf = this.activeLeaf
    if (
      newLeaf === false &&
      activeLeaf &&
      !activeLeaf.isPinned() &&
      this.isLeafSaved(activeLeaf) &&
      this.isLeafNavigable(activeLeaf)
    ) {
      return activeLeaf
    }
    const target = newLeaf === 'split' ? { split: 'right' as const } : undefined
    const id = this.createLeaf(
      { type: PLACEHOLDER_VIEW_TYPE, title: 'Untitled', state: null },
      target,
    )
    return this.getOrCreateRuntimeLeaf(id)!
  }

  private isLeafNavigable(leaf: WorkspaceLeaf): boolean {
    const node = this.getLeafById(leaf.id)
    if (!node) return false
    if (node.view.type === PLACEHOLDER_VIEW_TYPE) return true
    const instance = leaf.getView()
    if (instance) return instance.navigation
    // 尚未挂载的文件 leaf 仍可根据持久化的 { path } 判断为可导航。
    const state = node.view.state
    return (
      !!state &&
      typeof state === 'object' &&
      typeof (state as { path?: unknown }).path === 'string'
    )
  }

  private isLeafSaved(leaf: WorkspaceLeaf): boolean {
    const view = leaf.getView()
    return !(view instanceof EditableFileView) || view.canReplaceContent()
  }

  private getReusableFileLeaf(type: string): WorkspaceLeaf | null {
    const workspace = getActiveWorkspace(this.root)
    const visibleIds = REGION_KINDS.flatMap(kind =>
      kind !== 'main' && workspace[kind].collapsed
        ? [] : collectActiveLeafIds(workspace[kind].root))
    const candidates = visibleIds.map(id => this.getLeafById(id)!)
      .sort((a, b) =>
        Number(b.id === this.activeLeafId) - Number(a.id === this.activeLeafId) ||
        (this.viewLastFocused.get(b.id) ?? 0) - (this.viewLastFocused.get(a.id) ?? 0))
    for (const candidate of candidates) {
      if (candidate.view.type !== type) continue
      const leaf = this.getOrCreateRuntimeLeaf(candidate.id)!
      if (!leaf.isPinned() && this.isLeafNavigable(leaf) && this.isLeafSaved(leaf)) return leaf
    }
    const placeholder = candidates.find(candidate =>
      candidate.view.type === PLACEHOLDER_VIEW_TYPE && !candidate.pinned &&
      (candidate.id === this.activeLeafId || this.findLeafRegion(candidate.id) === 'main'))
    return placeholder ? this.getOrCreateRuntimeLeaf(placeholder.id) : null
  }

  /** 在指定或可复用的 leaf 中打开文件，并统一触发文件打开事件。 */
  async openFile(
    path: string,
    target: FileOpenTarget = false,
  ): Promise<WorkspaceLeaf> {
    const type = this.getFileViewType(path)
    const title = basename(path)
    const existing = this.listLeaves().find(
      (candidate) => filePathFromState(candidate.view.state) === path,
    )
    if (existing) {
      const leaf = this.getOrCreateRuntimeLeaf(existing.id)!
      this.setActiveLeaf(existing.id)
      this.trigger('file-open', path, leaf)
      return leaf
    }
    let leaf: WorkspaceLeaf
    if (target instanceof WorkspaceLeaf) {
      leaf = target
    } else if (isCreateLeafTarget(target)) {
      const id = this.createLeaf({ type, title, state: { path } }, target)
      leaf = this.getOrCreateRuntimeLeaf(id)!
    } else {
      leaf = target === false
        ? this.getReusableFileLeaf(type) ?? this.getLeaf(true)
        : this.getLeaf(target)
    }
    leaf.navigate({
      type,
      title,
      state: fileStateForLeaf(leaf, type, path),
    })
    this.setActiveLeaf(leaf.id)
    this.trigger('file-open', path, leaf)
    return leaf
  }

  onLayoutReady(callback: () => void): () => void {
    if (this.layoutReady) {
      callback()
      return () => {}
    }
    this.layoutReadyCallbacks.add(callback)
    return () => this.layoutReadyCallbacks.delete(callback)
  }

  markLayoutReady(): void {
    if (this.layoutReady) return
    this.layoutReady = true
    const callbacks = [...this.layoutReadyCallbacks]
    this.layoutReadyCallbacks.clear()
    for (const callback of callbacks) callback()
  }

  getActiveViewOfType<T extends View>(
    viewType: abstract new (...args: any[]) => T,
  ): T | null {
    const id = this.activeLeafId
    const instance = id ? this.leaves.get(id)?.view ?? null : null
    return instance instanceof viewType ? instance : null
  }

  getViewOfLeaf(leafId: string): View | null {
    return this.leaves.get(leafId)?.view ?? null
  }

  getViewRuntimeState(leafId: string): ViewRuntimeState | null {
    if (!this.getLeafById(leafId)) return null
    if (!this.getViewOfLeaf(leafId)) return 'deferred'
    return this.activeViewIds.has(leafId) ? 'active' : 'cached'
  }

  getViewCachePolicy(leafId: string): ViewCachePolicy | null {
    return this.getViewOfLeaf(leafId)?.getCachePolicy() ?? null
  }

  getViewCacheLimit(): number {
    return this.cachedViewLimit
  }

  setViewCacheLimit(limit: number): void {
    if (!Number.isFinite(limit) || limit < 0)
      throw new Error('View cache limit must be a non-negative number')
    this.cachedViewLimit = Math.floor(limit)
    this.enforceViewCacheLimit()
    this.commit(true, [])
  }

  /** 当前已实例化的视图；用于 App 关闭前完成待处理的持久化工作。 */
  listViewInstances(): View[] {
    return [...this.leaves.values()]
      .map((leaf) => leaf.view)
      .filter((view): view is View => view !== null)
  }

  /**
   * Captures current View state and immediately flushes the workspace layout.
   * Normal layout mutations still use the storage layer's debounce.
   */
  async save(): Promise<boolean> {
    for (const leafId of this.leaves.keys()) this.snapshotViewState(leafId)
    this.persistLayoutIfChanged()
    return this.flushWorkspaceSave()
  }

  /** 预览等内置模式之后、普通标签操作之前的插件模式菜单区域。 */
  buildTabModeMenu(menu: Menu, leafId: string): void {
    if (!this.getLeafById(leafId)) return
    this.trigger('tab-menu-mode', menu, this.getOrCreateRuntimeLeaf(leafId)!)
  }

  buildTabMenu(menu: Menu, leafId: string): void {
    if (!this.getLeafById(leafId)) return
    this.trigger('tab-menu', menu, this.getOrCreateRuntimeLeaf(leafId)!)
  }

  canPreviewLeaf(leafId: string): boolean {
    const view = this.getLeafById(leafId)?.view
    const path = filePathFromState(view?.state)
    const instance = this.getOrCreateViewInstance(leafId)
    return !!view && !!path && instance instanceof EditableFileView &&
      this.getRegisteredFileViewType(path) === view.type
  }

  isLeafPreview(leafId: string): boolean {
    const view = this.getLeafById(leafId)?.view
    return !!view && this.canPreviewLeaf(leafId) &&
      fileViewModeFromState(view.state) === 'view'
  }

  /** 切换前先保存可编辑文件，再把新 state 交给同一个 View 实例。 */
  async setLeafPreview(leafId: string, preview: boolean): Promise<void> {
    const initial = this.getLeafById(leafId)
    if (!initial || this.isLeafPreview(leafId) === preview) return
    if (preview && !this.canPreviewLeaf(leafId)) return

    this.snapshotViewState(leafId)
    const instance = this.leaves.get(leafId)?.view
    if (!(instance instanceof EditableFileView)) return
    if (preview) {
      await instance.save()
      if (instance.isDirty()) return
    }

    const current = this.getLeafById(leafId)
    const kind = this.findLeafRegion(leafId)
    if (!current || !kind) return
    const state = {
      ...asStateRecord(current.view.state),
      mode: preview ? 'view' : 'edit',
      embedded: false,
    }
    const ws = getActiveWorkspace(this.root)
    ws[kind].root = updateLeaf(ws[kind].root, leafId, { state })
    instance.setState(state)
    this.commit(true, [kind])
  }

  splitLeafAtSelf(leafId: string, edge: Edge): void {
    const kind = this.findLeafRegion(leafId)
    if (!kind) return
    const owner = findLeafOwner(
      getActiveWorkspace(this.root)[kind].root,
      leafId,
    )
    if (owner) this.splitLeaf(leafId, owner.id, edge)
  }

  getLeafEphemeralState(leafId: string): unknown {
    return this.ephemeralStates.get(leafId) ?? null
  }

  setLeafEphemeralState(leafId: string, state: unknown): void {
    if (!this.getLeafById(leafId)) return
    if (state === null || state === undefined)
      this.ephemeralStates.delete(leafId)
    else this.ephemeralStates.set(leafId, state)
  }

  setLeafPinned(leafId: string, pinned: boolean): void {
    this.updateLeafMetaState(leafId, { pinned })
  }

  setLeafGroup(leafId: string, group: string | null): void {
    this.updateLeafMetaState(leafId, { group: group ?? undefined })
  }

  private updateLeafMetaState(
    leafId: string,
    patch: Pick<LeafNode, 'pinned' | 'group'>,
  ): void {
    const kind = this.findLeafRegion(leafId)
    if (!kind) return
    const ws = getActiveWorkspace(this.root)
    ws[kind].root = updateLeafMeta(ws[kind].root, leafId, patch)
    this.commit(true, [kind])
  }

  listLeaves(): Array<{ id: string; region: RegionKind; view: ViewState }> {
    const result: Array<{ id: string; region: RegionKind; view: ViewState }> =
      []
    const ws = getActiveWorkspace(this.root)
    for (const kind of REGION_KINDS) {
      for (const leaf of collectLeaves(ws[kind].root)) {
        result.push({ id: leaf.id, region: kind, view: leaf.view })
      }
    }
    return result
  }

  private findLeafRegion(leafId: string): RegionKind | null {
    for (const kind of REGION_KINDS) {
      if (findLeafOwner(getActiveWorkspace(this.root)[kind].root, leafId))
        return kind
    }
    return null
  }

  private activeTabsOf(kind: RegionKind): TabsNode {
    const regionRoot = getActiveWorkspace(this.root)[kind].root
    const lastId = this.lastActiveTabs[kind]
    if (lastId) {
      const found = findTabsNode(regionRoot, lastId)
      if (found) return found
    }
    return findFirstTabs(regionRoot)
  }

  // ----- leaf API -----

  createLeaf(options: CreateLeafOptions, target?: CreateLeafTarget): string {
    const leaf = createLeaf({
      type: options.type,
      title: options.title,
      state: options.state ?? null,
    })
    const ws = getActiveWorkspace(this.root)
    let kind: RegionKind = 'main'
    if (target && 'tabsId' in target) {
      const targetKind = this.findTabsRegion(target.tabsId)
      if (!targetKind) throw new Error(`Tabs "${target.tabsId}" does not exist`)
      kind = targetKind
      if ('split' in target) {
        ws[kind].root = splitTabs(
          ws[kind].root,
          target.tabsId,
          target.split,
          leaf,
        )
      } else {
        const tabs = findTabsNode(ws[kind].root, target.tabsId)!
        ws[kind].root = insertLeafIntoTabs(
          ws[kind].root,
          target.tabsId,
          leaf,
          Math.min(target.index ?? tabs.children.length, tabs.children.length),
        )
      }
    } else if (target && 'region' in target) {
      kind = target.region
      const tabs = this.activeTabsOf(kind)
      ws[kind].root = insertLeafIntoTabs(
        ws[kind].root,
        tabs.id,
        leaf,
        tabs.children.length,
      )
    } else if (target && 'split' in target) {
      const tabs = this.activeTabsOf('main')
      ws.main.root = splitTabs(ws.main.root, tabs.id, target.split, leaf)
    } else {
      const tabs = this.activeTabsOf(kind)
      ws[kind].root = insertLeafIntoTabs(
        ws[kind].root,
        tabs.id,
        leaf,
        tabs.children.length,
      )
    }
    this.lastActiveTabs[kind] = findLeafOwner(ws[kind].root, leaf.id)!.id
    this.activeLeafId = leaf.id
    this.commit(true, [kind])
    this.triggerActiveLeafChange()
    return leaf.id
  }

  setActiveLeaf(leafId: string): void {
    const kind = this.findLeafRegion(leafId)
    if (!kind) return
    const ws = getActiveWorkspace(this.root)
    const owner = findLeafOwner(ws[kind].root, leafId)!
    const tabChanged = owner.activeId !== leafId
    const activeChanged = this.activeLeafId !== leafId
    const wasCollapsed = kind !== 'main' && ws[kind].collapsed
    if (!tabChanged && !activeChanged && !wasCollapsed) return

    if (tabChanged)
      ws[kind].root = activateTab(ws[kind].root, owner.id, leafId)
    const parts: LayoutPart[] = tabChanged || wasCollapsed ? [kind] : []
    if (wasCollapsed) {
      ws[kind].collapsed = false
      // 折叠钮图标随折叠状态翻转：左钮在 ribbon，右钮在主区标签条
      parts.push(kind === 'left' ? 'ribbon' : 'main')
    }
    this.lastActiveTabs[kind] = owner.id
    this.activeLeafId = leafId
    this.commit(true, parts)
    if (activeChanged) this.triggerActiveLeafChange()
  }

  /**
   * 显示 Leaf 所在的标签页并展开侧栏，但不改变全局 activeLeaf。
   * 供文件树等辅助视图响应“显示位置”请求时使用。
   */
  async revealLeaf(leafId: string): Promise<void> {
    const kind = this.findLeafRegion(leafId)
    if (!kind) return
    const ws = getActiveWorkspace(this.root)
    const owner = findLeafOwner(ws[kind].root, leafId)
    if (!owner) return
    const wasCollapsed = kind !== 'main' && ws[kind].collapsed
    if (owner.activeId !== leafId || wasCollapsed) {
      ws[kind].root = activateTab(ws[kind].root, owner.id, leafId)
      const parts: LayoutPart[] = [kind]
      if (kind !== 'main' && ws[kind].collapsed) {
        ws[kind].collapsed = false
        parts.push(kind === 'left' ? 'ribbon' : 'main')
      }
      this.lastActiveTabs[kind] = owner.id
      this.commit(true, parts)
    }
    // revealLeaf 完成时保证目标不再只是延迟状态，调用方可以安全访问 View。
    this.getOrCreateViewInstance(leafId)
  }

  closeLeaf(leafId: string): void {
    const view = this.leaves.get(leafId)?.view
    if (view && this.deferUnsafeViews(() => this.closeLeaf(leafId), [view])) return
    const kind = this.findLeafRegion(leafId)
    if (!kind) return
    const ws = getActiveWorkspace(this.root)
    const result = removeLeaf(ws[kind].root, leafId)
    // 关闭一个区域仅剩的 leaf 是刻意 no-op：RegionState.root 无法表示空树。
    if (!result) return
    this.destroyInstance(leafId)
    this.leaves.delete(leafId)
    this.ephemeralStates.delete(leafId)
    this.viewLastFocused.delete(leafId)
    ws[kind].root = result
    const activeChanged = this.activeLeafId === leafId
    if (activeChanged) {
      this.activeLeafId = findFirstTabs(result).activeId
    }
    this.commit(true, [kind])
    if (activeChanged) this.triggerActiveLeafChange()
  }

  getSiblingLeafIds(leafId: string): string[] {
    const kind = this.findLeafRegion(leafId)
    if (!kind) return []
    const owner = findLeafOwner(getActiveWorkspace(this.root)[kind].root, leafId)
    return owner?.children.map((leaf) => leaf.id) ?? []
  }

  closeOtherLeaves(leafId: string): void {
    const siblingIds = this.getSiblingLeafIds(leafId)
    if (!siblingIds.includes(leafId)) return
    for (const id of siblingIds) {
      if (id !== leafId) this.closeLeaf(id)
    }
  }

  closeLeavesToRight(leafId: string): void {
    const siblingIds = this.getSiblingLeafIds(leafId)
    const index = siblingIds.indexOf(leafId)
    if (index < 0) return
    for (const id of siblingIds.slice(index + 1).reverse()) this.closeLeaf(id)
  }

  setLeafTitle(leafId: string, title: string): void {
    this.updateLeafView(leafId, { title })
  }

  /** 更新已打开 leaf 的持久化 view 数据，并同步已创建的运行时实例。 */
  updateLeafView(leafId: string, patch: Partial<ViewState>): void {
    const kind = this.findLeafRegion(leafId)
    if (!kind) return
    const previous = this.getLeafById(leafId)
    if (!previous) return
    const view = this.leaves.get(leafId)?.view
    if (view && this.deferUnsafeViews(() => this.updateLeafView(leafId, patch), [view])) return
    const ws = getActiveWorkspace(this.root)
    if (patch.type !== undefined && patch.type !== previous.view.type) {
      // 新类型的 state 已由调用方给出，不能用旧 View 的快照覆盖。
      this.destroyInstance(leafId, false)
    }
    ws[kind].root = updateLeaf(ws[kind].root, leafId, patch)
    if (
      (patch.type === undefined || patch.type === previous.view.type) &&
      'state' in patch
    ) {
      this.leaves.get(leafId)?.view?.setState(patch.state)
    }
    this.commit(true, [kind])
  }

  /** View 自己写入状态时使用，避免把同一状态再回灌给当前实例。 */
  setLeafViewState(leafId: string, state: unknown): void {
    const kind = this.findLeafRegion(leafId)
    if (!kind) return
    const ws = getActiveWorkspace(this.root)
    ws[kind].root = updateLeaf(ws[kind].root, leafId, { state })
    // View 内部状态不属于布局变化。插件已经自行更新 DOM，这里只持久化，
    // 不发送 layout-change，也不让 Workspace 介入 Leaf 内部的渲染。
    this.persistLayoutIfChanged()
  }

  // ----- 状态访问（视图层使用）-----

  getRegionState(kind: RegionKind): RegionState {
    return getActiveWorkspace(this.root)[kind]
  }

  getRibbonHiddenItems(): Record<string, boolean> {
    return getActiveWorkspace(this.root).ribbon.hiddenItems
  }

  getStatusText(): { left: string; save: string; right: string } {
    return { ...this.statusText }
  }

  getWorkspaceNames(): string[] {
    return Object.keys(this.root.workspaces).sort()
  }

  getActiveWorkspaceName(): string {
    return this.root.active
  }

  // ----- 提交 -----

  // persist=false 用于拖拽过程中的瞬时状态（重渲染但不写 localStorage）。
  // parts 声明本次变更影响的范围，视图层据此做局部重渲染。
  private commit(persist = true, parts: LayoutPart[] | 'all' = 'all'): void {
    this.syncActiveViews()
    if (persist) this.persistLayoutIfChanged()
    const change: LayoutChange = { parts }
    this.trigger('layout-change', change)
  }

  /** 让可选插件向文件树右键菜单追加操作，而不让文件树依赖具体插件。 */
  buildFileMenu(menu: Menu, entry: VaultEntry): void {
    this.trigger('file-menu', menu, entry)
  }

  /** Plugins may handle a folder-name click; the disclosure arrow stays native. */
  openFolderNote(path: string): boolean {
    const request = { path, handled: false }
    this.trigger('folder-open', request)
    return request.handled
  }

  private findInitialActiveLeafId(): string | null {
    const workspace = getActiveWorkspace(this.root)
    return findFirstTabs(workspace.main.root).activeId || null
  }

  private triggerActiveLeafChange(): void {
    if (this.activeLeafId)
      this.viewLastFocused.set(this.activeLeafId, ++this.viewFocusSequence)
    this.trigger('active-leaf-change', this.activeLeaf)
  }

  private syncActiveViews(): void {
    const next = new Set<string>()
    const workspace = getActiveWorkspace(this.root)
    for (const kind of REGION_KINDS) {
      for (const id of collectActiveLeafIds(workspace[kind].root)) next.add(id)
    }
    for (const id of [...this.activeViewIds]) {
      if (next.has(id)) continue
      const instance = this.leaves.get(id)?.view
      instance?.onDeactivate()
      this.activeViewIds.delete(id)
      if (instance?.getCachePolicy() === 'destroy-on-deactivate' &&
        (!(instance instanceof EditableFileView) || instance.canReplaceContent())) {
        this.destroyInstance(id)
      }
    }
    for (const id of next) {
      const instance = this.leaves.get(id)?.view
      if (instance) this.activateInstance(id, instance)
    }
    this.enforceViewCacheLimit()
  }

  private activateInstance(leafId: string, instance: View): void {
    if (this.activeViewIds.has(leafId) || !this.isLeafActive(leafId)) return
    this.activeViewIds.add(leafId)
    this.touchView(leafId)
    instance.onActivate()
  }

  private touchView(leafId: string): void {
    this.viewAccessSequence += 1
    this.viewLastActive.set(leafId, this.viewAccessSequence)
  }

  private enforceViewCacheLimit(): void {
    const candidates = [...this.leaves.entries()]
      .filter(([leafId, leaf]) =>
        leaf.view !== null &&
        !this.activeViewIds.has(leafId) &&
        this.isLeafSaved(leaf) &&
        leaf.view.getCachePolicy() === 'lru',
      )
      .sort(
        ([leftId], [rightId]) =>
          (this.viewLastActive.get(leftId) ?? 0) -
          (this.viewLastActive.get(rightId) ?? 0),
      )
    const overflow = candidates.length - this.cachedViewLimit
    if (overflow <= 0) return
    for (const [leafId] of candidates.slice(0, overflow))
      this.destroyInstance(leafId)
  }

  private isLeafActive(leafId: string): boolean {
    const workspace = getActiveWorkspace(this.root)
    return REGION_KINDS.some((kind) =>
      collectActiveLeafIds(workspace[kind].root).includes(leafId),
    )
  }

  // ----- 视图层手势 -----

  addPlaceholderLeaf(tabsId: string): void {
    const kind = this.findTabsRegion(tabsId)
    if (!kind) return
    const ws = getActiveWorkspace(this.root)
    const tabs = findTabsNode(ws[kind].root, tabsId)!
    const leaf = createLeaf({
      type: PLACEHOLDER_VIEW_TYPE,
      title: `Untitled ${tabs.children.length + 1}`,
      state: null,
    })
    ws[kind].root = insertLeafIntoTabs(
      ws[kind].root,
      tabsId,
      leaf,
      tabs.children.length,
    )
    this.lastActiveTabs[kind] = tabsId
    this.activeLeafId = leaf.id
    this.commit(true, [kind])
    this.triggerActiveLeafChange()
  }

  private findTabsRegion(tabsId: string): RegionKind | null {
    for (const kind of REGION_KINDS) {
      if (findTabsNode(getActiveWorkspace(this.root)[kind].root, tabsId))
        return kind
    }
    return null
  }

  moveLeaf(leafId: string, targetTabsId: string, index: number): void {
    const sourceKind = this.findLeafRegion(leafId)
    const targetKind = this.findTabsRegion(targetTabsId)
    if (!sourceKind || !targetKind) return
    const ws = getActiveWorkspace(this.root)
    const owner = findLeafOwner(ws[sourceKind].root, leafId)!
    if (owner.id === targetTabsId) {
      ws[sourceKind].root = reorderTab(
        ws[sourceKind].root,
        targetTabsId,
        leafId,
        index,
      )
      this.commit(true, [sourceKind])
      return
    }
    const leaf = findLeaf(ws[sourceKind].root, leafId)!
    const removed = removeLeaf(ws[sourceKind].root, leafId)
    // RegionState.root 不能表示空树；最后一个 leaf 被移走时留下
    // placeholder，让侧栏面板也能在左右 region 之间自由移动。
    const sourceRoot = removed ?? createPlaceholderTabs()
    // 先在"移除后"的树上确认目标组还存在（防御：目标组理论上不会因这次
    // 移除被剪枝——那只发生在目标就是源组自身时，而那走的是上面的重排分支）
    const targetTree = targetKind === sourceKind ? sourceRoot : ws[targetKind].root
    const targetNow = findTabsNode(targetTree, targetTabsId)
    if (!targetNow) return
    ws[sourceKind].root = sourceRoot
    if (!removed) this.lastActiveTabs[sourceKind] = findFirstTabs(sourceRoot).id
    const clamped = Math.min(index, targetNow.children.length)
    ws[targetKind].root = insertLeafIntoTabs(
      ws[targetKind].root,
      targetTabsId,
      leaf,
      clamped,
    )
    this.lastActiveTabs[targetKind] = targetTabsId
    this.activeLeafId = leafId
    this.commit(
      true,
      sourceKind === targetKind ? [sourceKind] : [sourceKind, targetKind],
    )
    this.triggerActiveLeafChange()
  }

  splitLeaf(leafId: string, targetTabsId: string, edge: Edge): void {
    const sourceKind = this.findLeafRegion(leafId)
    const targetKind = this.findTabsRegion(targetTabsId)
    if (!sourceKind || !targetKind) return
    const ws = getActiveWorkspace(this.root)
    const leaf = findLeaf(ws[sourceKind].root, leafId)!
    const removed = removeLeaf(ws[sourceKind].root, leafId)
    const sourceRoot = removed ?? createPlaceholderTabs()
    const targetTree = targetKind === sourceKind ? sourceRoot : ws[targetKind].root
    if (!findTabsNode(targetTree, targetTabsId)) return
    ws[sourceKind].root = sourceRoot
    if (!removed) this.lastActiveTabs[sourceKind] = findFirstTabs(sourceRoot).id
    ws[targetKind].root = splitTabs(
      ws[targetKind].root,
      targetTabsId,
      edge,
      leaf,
    )
    this.lastActiveTabs[targetKind] = findLeafOwner(
      ws[targetKind].root,
      leafId,
    )!.id
    this.activeLeafId = leafId
    this.commit(
      true,
      sourceKind === targetKind ? [sourceKind] : [sourceKind, targetKind],
    )
    this.triggerActiveLeafChange()
  }

  resizeSplitIn(
    kind: RegionKind,
    splitId: string,
    sizes: number[],
    persist = true,
  ): void {
    const ws = getActiveWorkspace(this.root)
    ws[kind].root = resizeSplit(ws[kind].root, splitId, sizes)
    this.commit(persist, [kind])
  }

  setSidebarWidth(kind: SidebarKind, width: number): void {
    const region = getActiveWorkspace(this.root)[kind]
    const wasCollapsed = region.collapsed
    if (width <= SIDEBAR_COLLAPSE_THRESHOLD) {
      // 保留最后一次可见宽度，重新展开时恢复，而不是从 0px 开始。
      region.collapsed = true
    } else {
      region.width = clamp(width, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH)
      region.collapsed = false
    }
    const parts: LayoutPart[] = [kind]
    if (region.collapsed !== wasCollapsed)
      parts.push(kind === 'left' ? 'ribbon' : 'main')
    this.commit(true, parts)
  }

  toggleSidebar(kind: SidebarKind): void {
    const region = getActiveWorkspace(this.root)[kind]
    region.collapsed = !region.collapsed
    // 折叠钮图标随折叠状态翻转：左钮在 ribbon，右钮在主区标签条
    this.commit(true, [kind, kind === 'left' ? 'ribbon' : 'main'])
  }

  setRibbonItemHidden(id: string, hidden: boolean): void {
    getActiveWorkspace(this.root).ribbon.hiddenItems[id] = hidden
    this.commit(true, ['ribbon'])
  }

  // 状态栏文本是临时状态：触发重渲染但不持久化。
  setStatusBar(side: 'left' | 'right', text: string): void {
    this.statusText[side] = text
    this.commit(false, ['statusbar'])
  }

  private persistLayoutIfChanged(): boolean {
    const layout = serializeLayout(this.root)
    if (layout === null || layout === this.persistedLayout) return false
    getActiveWorkspace(this.root).mtime = Date.now()
    const serialized = serializeState(this.root)
    if (serialized === null) return false
    this.storage.setItem(STORAGE_KEY, serialized)
    this.persistedLayout = layout
    this.saveRevision += 1
    this.setWorkspaceSaveStatus('正在保存工作区…')
    this.scheduleWorkspaceSave()
    return true
  }

  private scheduleWorkspaceSave(): void {
    if (this.saveTimer !== null) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      void this.flushWorkspaceSave()
    }, WORKSPACE_SAVE_DELAY)
    unrefTimer(this.saveTimer)
  }

  private flushWorkspaceSave(): Promise<boolean> {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    if (this.savePromise) return this.savePromise
    if (this.savedRevision === this.saveRevision) return Promise.resolve(false)

    const revision = this.saveRevision
    this.setWorkspaceSaveStatus('正在保存工作区…')
    const pending = (async () => {
      try {
        await this.storage.flush?.()
        this.savedRevision = Math.max(this.savedRevision, revision)
        if (this.savedRevision === this.saveRevision) {
          const time = new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
          this.setWorkspaceSaveStatus(`工作区已保存 ${time}`)
          this.scheduleSaveStatusClear()
        }
        return true
      } catch (error) {
        this.setWorkspaceSaveStatus('工作区保存失败')
        throw error
      } finally {
        this.savePromise = null
        if (this.savedRevision !== this.saveRevision)
          this.scheduleWorkspaceSave()
      }
    })()
    this.savePromise = pending
    return pending
  }

  private setWorkspaceSaveStatus(text: string): void {
    if (this.saveStatusTimer !== null) {
      clearTimeout(this.saveStatusTimer)
      this.saveStatusTimer = null
    }
    if (this.statusText.save === text) return
    this.statusText.save = text
    this.trigger('layout-change', { parts: ['statusbar'] })
  }

  private scheduleSaveStatusClear(): void {
    this.saveStatusTimer = setTimeout(() => {
      this.saveStatusTimer = null
      if (!this.statusText.save.startsWith('工作区已保存')) return
      this.statusText.save = ''
      this.trigger('layout-change', { parts: ['statusbar'] })
    }, WORKSPACE_SAVE_STATUS_DURATION)
    unrefTimer(this.saveStatusTimer)
  }

  // ----- 多工作区 -----

  switchWorkspace(name: string): void {
    if (name === this.root.active) return
    if (this.deferUnsafeViews(() => this.switchWorkspace(name))) return
    this.destroyAllInstances()
    this.root = activateWorkspaceState(this.root, name)
    this.lastActiveTabs = { left: null, main: null, right: null }
    this.activeLeafId = this.findInitialActiveLeafId()
    this.commit()
    this.triggerActiveLeafChange()
  }

  addWorkspace(name: string): void {
    if (this.deferUnsafeViews(() => this.addWorkspace(name))) return
    this.destroyAllInstances()
    this.root = addWorkspaceState(this.root, name)
    this.lastActiveTabs = { left: null, main: null, right: null }
    this.activeLeafId = this.findInitialActiveLeafId()
    this.commit()
    this.triggerActiveLeafChange()
  }

  deleteWorkspace(name: string): void {
    const wasActive = this.root.active === name
    if (wasActive && this.deferUnsafeViews(() => this.deleteWorkspace(name))) return
    if (wasActive) this.destroyAllInstances()
    this.root = removeWorkspaceState(this.root, name)
    if (wasActive) {
      this.lastActiveTabs = { left: null, main: null, right: null }
      this.activeLeafId = this.findInitialActiveLeafId()
    }
    this.commit()
    if (wasActive) this.triggerActiveLeafChange()
  }

  private destroyAllInstances(): void {
    for (const leafId of [...this.leaves.keys()])
      this.destroyInstance(leafId)
    this.leaves.clear()
    this.ephemeralStates.clear()
    this.viewLastActive.clear()
    this.viewLastFocused.clear()
  }

  private deferUnsafeViews(action: () => void, views = this.listViewInstances()): boolean {
    const pending = views.filter((view): view is EditableFileView =>
      view instanceof EditableFileView && !view.canReplaceContent())
    if (!pending.length) return false
    void Promise.all(pending.map(view => view.prepareClose()))
      .then(action).catch(error => new Notice(error instanceof Error ? error.message : String(error)))
    return true
  }
}

function fileStateForLeaf(
  leaf: WorkspaceLeaf,
  type: string,
  path: string,
): { path: string } & Record<string, unknown> {
  const current = leaf.getViewState()
  return current?.type === type ? withPath(current.state, path) : { path }
}

function withPath(state: unknown, path: string): { path: string } {
  if (state && typeof state === 'object' && !Array.isArray(state)) {
    return { ...(state as Record<string, unknown>), path }
  }
  return { path }
}

function asStateRecord(state: unknown): Record<string, unknown> {
  return state && typeof state === 'object' && !Array.isArray(state)
    ? state as Record<string, unknown>
    : {}
}

function filePathFromState(state: unknown): string | null {
  const path = asStateRecord(state).path
  return typeof path === 'string' && path !== '' ? path : null
}

function fileViewModeFromState(state: unknown): 'view' | 'edit' {
  return asStateRecord(state).mode === 'view' ? 'view' : 'edit'
}

function isCreateLeafTarget(
  target: FileOpenTarget,
): target is CreateLeafTarget {
  return typeof target === 'object' && !(target instanceof WorkspaceLeaf)
}

function normalizeExtension(extension: string): string {
  return extension.replace(/^\./, '').toLowerCase()
}

function serializeLayout(root: RootState): string | null {
  const workspaces = Object.fromEntries(
    Object.entries(root.workspaces).map(([name, workspace]) => [
      name,
      { ...workspace, mtime: 0 },
    ]),
  )
  return serializeState({ ...root, workspaces })
}

function serializeState(value: unknown): string | null {
  try {
    return JSON.stringify(value)
  } catch {
    return null
  }
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  ;(timer as unknown as { unref?: () => void }).unref?.()
}

export function createWorkspace(storage: StorageLike): Workspace {
  return new Workspace(storage)
}
