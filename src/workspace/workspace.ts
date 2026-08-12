import type { IconNode } from 'lucide'
import type { App } from '../App.ts'
import type { Menu } from '../components/Menu.ts'
import type { ViewCachePolicy, ViewState } from '../components/View.ts'
import { View } from '../components/View.ts'
import { Events } from '../events.ts'
import { mountLayout } from './layout.ts'

// =====================================================================
// 树模型（纯函数）— split / tabs / leaf 递归布局树，不含任何 DOM
// =====================================================================

export type Direction = 'horizontal' | 'vertical'
export type Edge = 'top' | 'bottom' | 'left' | 'right'

export interface LeafNode {
  id: string
  type: 'leaf'
  view: ViewState
  pinned?: boolean
  group?: string
}

export interface TabsNode {
  id: string
  type: 'tabs'
  children: LeafNode[]
  activeId: string
}

export interface SplitNode {
  id: string
  type: 'split'
  direction: Direction
  children: PaneNode[]
  sizes: number[]
}

export type PaneNode = SplitNode | TabsNode

export function createLeaf(view: ViewState): LeafNode {
  return { id: crypto.randomUUID(), type: 'leaf', view: { ...view } }
}

export function createTabs(leaves: LeafNode[]): TabsNode {
  return {
    id: crypto.randomUUID(),
    type: 'tabs',
    children: leaves,
    activeId: leaves[0]?.id ?? '',
  }
}

export function createSplit(
  direction: Direction,
  children: PaneNode[],
): SplitNode {
  const count = children.length
  return {
    id: crypto.randomUUID(),
    type: 'split',
    direction,
    children,
    sizes: children.map(() => 1 / count),
  }
}

export function findTabsNode(root: PaneNode, tabsId: string): TabsNode | null {
  if (root.type === 'tabs') return root.id === tabsId ? root : null
  for (const child of root.children) {
    const found = findTabsNode(child, tabsId)
    if (found) return found
  }
  return null
}

export function findLeafOwner(root: PaneNode, leafId: string): TabsNode | null {
  if (root.type === 'tabs') {
    return root.children.some((leaf) => leaf.id === leafId) ? root : null
  }
  for (const child of root.children) {
    const found = findLeafOwner(child, leafId)
    if (found) return found
  }
  return null
}

export function findLeaf(root: PaneNode, leafId: string): LeafNode | null {
  const owner = findLeafOwner(root, leafId)
  return owner
    ? (owner.children.find((leaf) => leaf.id === leafId) ?? null)
    : null
}

// Splits are never empty (removal prunes them), so depth-first descent
// always terminates at a tabs node.
export function findFirstTabs(root: PaneNode): TabsNode {
  return root.type === 'tabs' ? root : findFirstTabs(root.children[0])
}

export function removeLeaf(root: PaneNode, leafId: string): PaneNode | null {
  if (root.type === 'tabs') {
    const children = root.children.filter((leaf) => leaf.id !== leafId)
    if (children.length === 0) return null
    const activeId = root.activeId === leafId ? children[0].id : root.activeId
    return { ...root, children, activeId }
  }
  const newChildren: PaneNode[] = []
  const newSizes: number[] = []
  root.children.forEach((child, i) => {
    const result = removeLeaf(child, leafId)
    if (result) {
      newChildren.push(result)
      newSizes.push(root.sizes[i])
    }
  })
  if (newChildren.length === 0) return null
  if (newChildren.length === 1) return newChildren[0]
  const total = newSizes.reduce((a, b) => a + b, 0)
  return {
    ...root,
    children: newChildren,
    sizes: newSizes.map((s) => s / total),
  }
}

export function insertLeafIntoTabs(
  root: PaneNode,
  tabsId: string,
  leaf: LeafNode,
  index: number,
): PaneNode {
  if (root.type === 'tabs') {
    if (root.id !== tabsId) return root
    const children = [...root.children]
    children.splice(index, 0, leaf)
    return { ...root, children, activeId: leaf.id }
  }
  return {
    ...root,
    children: root.children.map((child) =>
      insertLeafIntoTabs(child, tabsId, leaf, index),
    ),
  }
}

export function splitTabs(
  root: PaneNode,
  targetTabsId: string,
  edge: Edge,
  leaf: LeafNode,
): PaneNode {
  if (root.type === 'tabs') {
    if (root.id !== targetTabsId) return root
    const direction: Direction =
      edge === 'left' || edge === 'right' ? 'horizontal' : 'vertical'
    const newTabs = createTabs([leaf])
    const first = edge === 'left' || edge === 'top'
    const children = first ? [newTabs, root] : [root, newTabs]
    return createSplit(direction, children)
  }
  return {
    ...root,
    children: root.children.map((child) =>
      splitTabs(child, targetTabsId, edge, leaf),
    ),
  }
}

export function reorderTab(
  root: PaneNode,
  tabsId: string,
  leafId: string,
  toIndex: number,
): PaneNode {
  if (root.type === 'tabs') {
    if (root.id !== tabsId) return root
    const fromIndex = root.children.findIndex((leaf) => leaf.id === leafId)
    if (fromIndex === -1) return root
    const children = [...root.children]
    const [moved] = children.splice(fromIndex, 1)
    const adjustedIndex = toIndex > fromIndex ? toIndex - 1 : toIndex
    children.splice(adjustedIndex, 0, moved)
    return { ...root, children }
  }
  return {
    ...root,
    children: root.children.map((child) =>
      reorderTab(child, tabsId, leafId, toIndex),
    ),
  }
}

export function resizeSplit(
  root: PaneNode,
  splitId: string,
  sizes: number[],
): PaneNode {
  if (root.type === 'split') {
    if (root.id === splitId) return { ...root, sizes }
    return {
      ...root,
      children: root.children.map((child) =>
        resizeSplit(child, splitId, sizes),
      ),
    }
  }
  return root
}

export function activateTab(
  root: PaneNode,
  tabsId: string,
  leafId: string,
): PaneNode {
  if (root.type === 'tabs') {
    if (root.id !== tabsId) return root
    return { ...root, activeId: leafId }
  }
  return {
    ...root,
    children: root.children.map((child) => activateTab(child, tabsId, leafId)),
  }
}

export function collectLeaves(root: PaneNode): LeafNode[] {
  if (root.type === 'tabs') return [...root.children]
  return root.children.flatMap((child) => collectLeaves(child))
}

export function collectActiveLeafIds(root: PaneNode): string[] {
  if (root.type === 'tabs') return root.activeId ? [root.activeId] : []
  return root.children.flatMap((child) => collectActiveLeafIds(child))
}

export function updateLeaf(
  root: PaneNode,
  leafId: string,
  patch: Partial<ViewState>,
): PaneNode {
  if (root.type === 'tabs') {
    return {
      ...root,
      children: root.children.map((leaf) =>
        leaf.id === leafId
          ? { ...leaf, view: { ...leaf.view, ...patch } }
          : leaf,
      ),
    }
  }
  return {
    ...root,
    children: root.children.map((child) => updateLeaf(child, leafId, patch)),
  }
}

export function updateLeafMeta(
  root: PaneNode,
  leafId: string,
  patch: Pick<LeafNode, 'pinned' | 'group'>,
): PaneNode {
  if (root.type === 'tabs') {
    return {
      ...root,
      children: root.children.map((leaf) =>
        leaf.id === leafId ? { ...leaf, ...patch } : leaf,
      ),
    }
  }
  return {
    ...root,
    children: root.children.map((child) =>
      updateLeafMeta(child, leafId, patch),
    ),
  }
}

// =====================================================================
// 持久化 — RootState 结构、校验、localStorage 读写、工作区 CRUD（纯函数）
// =====================================================================

export interface RegionState {
  root: PaneNode
  width: number
  collapsed: boolean
}

export interface RibbonState {
  hiddenItems: Record<string, boolean>
}

export interface StoredWorkspace {
  main: RegionState
  left: RegionState
  right: RegionState
  ribbon: RibbonState
  mtime: number
}

export interface RootState {
  workspaces: Record<string, StoredWorkspace>
  active: string
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export const STORAGE_KEY = 'cnote:workspace'
export const SIDEBAR_MIN_WIDTH = 200
export const SIDEBAR_MAX_WIDTH = 600
export const DEFAULT_WORKSPACE_NAME = 'default'
export const PLACEHOLDER_VIEW_TYPE = 'placeholder'

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

function placeholderLeaf(title: string): LeafNode {
  return createLeaf({ type: PLACEHOLDER_VIEW_TYPE, title, state: null })
}

function createPlaceholderTabs(): TabsNode {
  return createTabs([placeholderLeaf('Untitled')])
}

function buildDefaultRegion(titles: string[], width: number): RegionState {
  return {
    root: createTabs(titles.map(placeholderLeaf)),
    width,
    collapsed: false,
  }
}

function buildDefaultWorkspace(): StoredWorkspace {
  return {
    left: buildDefaultRegion(['Files', 'Search'], 300),
    right: buildDefaultRegion(['Outline', 'Backlinks'], 300),
    main: buildDefaultRegion(['Untitled'], 0),
    ribbon: { hiddenItems: {} },
    mtime: 0,
  }
}

export function buildDefaultRootState(): RootState {
  return {
    workspaces: { [DEFAULT_WORKSPACE_NAME]: buildDefaultWorkspace() },
    active: DEFAULT_WORKSPACE_NAME,
  }
}

function isLeafNode(value: unknown): value is LeafNode {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  if (typeof v.id !== 'string' || v.type !== 'leaf') return false
  if (typeof v.view !== 'object' || v.view === null) return false
  const view = v.view as Record<string, unknown>
  return (
    typeof view.type === 'string' &&
    typeof view.title === 'string' &&
    (v.pinned === undefined || typeof v.pinned === 'boolean') &&
    (v.group === undefined || typeof v.group === 'string')
  )
}

function isTabsNode(value: unknown): value is TabsNode {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return (
    v.type === 'tabs' &&
    typeof v.id === 'string' &&
    Array.isArray(v.children) &&
    v.children.length > 0 &&
    v.children.every(isLeafNode) &&
    typeof v.activeId === 'string'
  )
}

function isPaneNode(value: unknown): value is PaneNode {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  if (v.type === 'tabs') return isTabsNode(value)
  if (v.type === 'split') {
    return (
      typeof v.id === 'string' &&
      (v.direction === 'horizontal' || v.direction === 'vertical') &&
      Array.isArray(v.children) &&
      v.children.length > 0 &&
      v.children.every(isPaneNode) &&
      Array.isArray(v.sizes) &&
      v.sizes.every((size) => typeof size === 'number')
    )
  }
  return false
}

function isRegionState(value: unknown): value is RegionState {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return (
    isPaneNode(v.root) &&
    typeof v.width === 'number' &&
    typeof v.collapsed === 'boolean'
  )
}

function isStoredWorkspace(value: unknown): value is StoredWorkspace {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  const ribbon = v.ribbon as Record<string, unknown> | null
  return (
    isRegionState(v.main) &&
    isRegionState(v.left) &&
    isRegionState(v.right) &&
    typeof ribbon === 'object' &&
    ribbon !== null &&
    typeof ribbon.hiddenItems === 'object' &&
    typeof v.mtime === 'number'
  )
}

function isRootState(value: unknown): value is RootState {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  if (
    typeof v.active !== 'string' ||
    typeof v.workspaces !== 'object' ||
    v.workspaces === null
  ) {
    return false
  }
  const workspaces = v.workspaces as Record<string, unknown>
  const names = Object.keys(workspaces)
  if (names.length === 0 || !names.includes(v.active)) return false
  return names.every((name) => isStoredWorkspace(workspaces[name]))
}

export function loadState(storage: StorageLike): RootState {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return buildDefaultRootState()
    const parsed: unknown = JSON.parse(raw)
    return isRootState(parsed) ? parsed : buildDefaultRootState()
  } catch {
    return buildDefaultRootState()
  }
}

export function saveState(storage: StorageLike, state: RootState): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // ignore write failures (e.g. private-browsing storage quota)
  }
}

export function getActiveWorkspace(root: RootState): StoredWorkspace {
  return root.workspaces[root.active]
}

export function activateWorkspaceState(
  root: RootState,
  name: string,
): RootState {
  if (!(name in root.workspaces)) {
    throw new Error(`Workspace "${name}" does not exist`)
  }
  return { ...root, active: name }
}

export function addWorkspaceState(root: RootState, name: string): RootState {
  if (!name || name in root.workspaces) {
    throw new Error(`Invalid or duplicate workspace name "${name}"`)
  }
  return {
    workspaces: { ...root.workspaces, [name]: buildDefaultWorkspace() },
    active: name,
  }
}

export function removeWorkspaceState(root: RootState, name: string): RootState {
  const names = Object.keys(root.workspaces)
  if (names.length <= 1) {
    throw new Error('Cannot delete the only remaining workspace')
  }
  if (!(name in root.workspaces)) {
    throw new Error(`Workspace "${name}" does not exist`)
  }
  const workspaces = { ...root.workspaces }
  delete workspaces[name]
  const active =
    root.active === name ? [...Object.keys(workspaces)].sort()[0] : root.active
  return { workspaces, active }
}

// =====================================================================
// Workspace — 单一 Store + 对外 API（视图注册表 / leaf 操作 / 事件）
// =====================================================================

export type RegionKind = 'left' | 'main' | 'right'
export type SidebarKind = 'left' | 'right'

export type ViewFactory = (leaf: WorkspaceLeaf) => View

export interface CreateLeafOptions {
  type: string
  title: string
  state?: unknown
}

export type CreateLeafTarget =
  | { region: RegionKind }
  | { split: Edge }
  | { tabsId: string; index?: number }
  | { tabsId: string; split: Edge }

export interface RibbonAction {
  id: string
  title: string
  icon: IconNode
  /** 默认添加到顶部；底部区域中，越早添加的 action 越靠下。 */
  position?: 'top' | 'bottom'
  onClick: () => void
}

// layout-change 的变更范围：视图层据此只重渲染受影响的部分，
// 折叠一个侧栏不会重建其余区域的 DOM。
export type LayoutPart = RegionKind | 'ribbon' | 'statusbar'

export interface LayoutChange {
  parts: LayoutPart[] | 'all'
}

export type WorkspaceEvents = {
  'active-leaf-change': (leaf: WorkspaceLeaf | null) => void
  'file-open': (path: string, leaf: WorkspaceLeaf) => void
  'file-reveal': (path: string) => void
  'tab-menu': (menu: Menu, leaf: WorkspaceLeaf) => void
  'layout-change': (change: LayoutChange) => void
}

export type LeafTarget = boolean | 'tab' | 'split'
export type ViewRuntimeState = 'deferred' | 'active' | 'cached'
export type LinkOpener = (
  path: string,
  leaf: WorkspaceLeaf,
) => void | Promise<void>

const REGION_KINDS: RegionKind[] = ['left', 'main', 'right']

export class Workspace extends Events<WorkspaceEvents> {
  private appInstance: App | null = null
  private storage: StorageLike
  private root: RootState
  private factories = new Map<string, ViewFactory>()
  private leaves = new Map<string, WorkspaceLeaf>()
  private activeViewIds = new Set<string>()
  private viewLastActive = new Map<string, number>()
  private viewAccessSequence = 0
  private cachedViewLimit = 8
  private lastActiveTabs: Record<RegionKind, string | null> = {
    left: null,
    main: null,
    right: null,
  }
  private statusText = { left: '', right: '' }
  private ribbonActions: RibbonAction[] = []
  private activeLeafId: string | null = null
  private linkOpener: LinkOpener | null = null
  private layoutReadyCallbacks = new Set<() => void>()
  private ephemeralStates = new Map<string, unknown>()
  layoutReady = false

  constructor(storage: StorageLike) {
    super()
    this.storage = storage
    this.root = loadState(storage)
    this.activeLeafId = this.findInitialActiveLeafId()
  }

  get app(): App {
    if (!this.appInstance) throw new Error('Workspace 尚未挂载到 App')
    return this.appInstance
  }

  /** App session 建立时注入；同一个 Workspace 不可跨 App 复用。 */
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

  registerView(type: string, factory: ViewFactory): void {
    if (this.factories.has(type)) {
      throw new Error(`View type "${type}" already registered`)
    }
    this.factories.set(type, factory)
    // 首次挂载前这只更新注册表；挂载后则重渲染可能存在的占位内容。
    this.commit(false)
  }

  /** 注销视图类型：销毁该类型的所有实例，对应 leaf 退回占位；未注册则静默 */
  unregisterView(type: string): void {
    if (!this.factories.delete(type)) return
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

  /** 由 App 注入文件解析/打开实现，Workspace 本身不依赖 Vault。 */
  setLinkOpener(opener: LinkOpener | null): void {
    this.linkOpener = opener
  }

  async openLinkText(
    linktext: string,
    _sourcePath = '',
    newLeaf: LeafTarget | WorkspaceLeaf = false,
  ): Promise<WorkspaceLeaf> {
    if (!this.linkOpener) throw new Error('Workspace 尚未配置文件打开器')
    const leaf =
      newLeaf instanceof WorkspaceLeaf ? newLeaf : this.getLeaf(newLeaf)
    await this.linkOpener(linktext, leaf)
    this.trigger('file-open', linktext, leaf)
    return leaf
  }

  /** 请求文件浏览器展开并选中指定文件或文件夹。 */
  revealFile(path: string): void {
    this.trigger('file-reveal', path)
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

  /** 当前已实例化的视图；用于 session 关闭前完成待处理的持久化工作。 */
  listViewInstances(): View[] {
    return [...this.leaves.values()]
      .map((leaf) => leaf.view)
      .filter((view): view is View => view !== null)
  }

  buildTabMenu(menu: Menu, leafId: string): void {
    if (!this.getLeafById(leafId)) return
    this.trigger('tab-menu', menu, this.getOrCreateRuntimeLeaf(leafId)!)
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
    ws[kind].root = activateTab(ws[kind].root, owner.id, leafId)
    const parts: LayoutPart[] = [kind]
    if (kind !== 'main' && ws[kind].collapsed) {
      ws[kind].collapsed = false
      // 折叠钮图标随折叠状态翻转：左钮在 ribbon，右钮在主区标签条
      parts.push(kind === 'left' ? 'ribbon' : 'main')
    }
    this.lastActiveTabs[kind] = owner.id
    this.activeLeafId = leafId
    this.commit(true, parts)
    this.triggerActiveLeafChange()
  }

  closeLeaf(leafId: string): void {
    const kind = this.findLeafRegion(leafId)
    if (!kind) return
    const ws = getActiveWorkspace(this.root)
    const result = removeLeaf(ws[kind].root, leafId)
    // 关闭一个区域仅剩的 leaf 是刻意 no-op：RegionState.root 无法表示空树。
    if (!result) return
    this.destroyInstance(leafId)
    this.leaves.delete(leafId)
    this.ephemeralStates.delete(leafId)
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
    this.commit(true, [kind])
  }

  // ----- 状态访问（视图层使用）-----

  getRegionState(kind: RegionKind): RegionState {
    return getActiveWorkspace(this.root)[kind]
  }

  getRibbonHiddenItems(): Record<string, boolean> {
    return getActiveWorkspace(this.root).ribbon.hiddenItems
  }

  getStatusText(): { left: string; right: string } {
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
    if (persist) {
      getActiveWorkspace(this.root).mtime = Date.now()
      saveState(this.storage, this.root)
    }
    const change: LayoutChange = { parts }
    this.trigger('layout-change', change)
  }

  private findInitialActiveLeafId(): string | null {
    const workspace = getActiveWorkspace(this.root)
    return findFirstTabs(workspace.main.root).activeId || null
  }

  private triggerActiveLeafChange(): void {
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
      if (instance?.getCachePolicy() === 'destroy-on-deactivate') {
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
    getActiveWorkspace(this.root)[kind].width = clamp(
      width,
      SIDEBAR_MIN_WIDTH,
      SIDEBAR_MAX_WIDTH,
    )
    this.commit(true, [kind])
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

  // ----- 多工作区 -----

  switchWorkspace(name: string): void {
    if (name === this.root.active) return
    this.destroyAllInstances()
    this.root = activateWorkspaceState(this.root, name)
    this.lastActiveTabs = { left: null, main: null, right: null }
    this.activeLeafId = this.findInitialActiveLeafId()
    this.commit()
    this.triggerActiveLeafChange()
  }

  addWorkspace(name: string): void {
    this.destroyAllInstances()
    this.root = addWorkspaceState(this.root, name)
    this.lastActiveTabs = { left: null, main: null, right: null }
    this.activeLeafId = this.findInitialActiveLeafId()
    this.commit()
    this.triggerActiveLeafChange()
  }

  deleteWorkspace(name: string): void {
    const wasActive = this.root.active === name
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
  }
}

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
    return this.workspace.openLinkText(path, '', this).then(() => undefined)
  }

  detach(): void {
    this.workspace.closeLeaf(this.id)
  }
}

function filePathOfViewState(viewState: ViewState): string | null {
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

// =====================================================================
// 入口 — 状态创建与 DOM 挂载分离，让插件先完成全部注册。
// =====================================================================

export function createWorkspace(storage: StorageLike): Workspace {
  return new Workspace(storage)
}

export function mountWorkspace(
  workspace: Workspace,
  container: HTMLElement,
): () => void {
  return mountLayout(workspace, container)
}
