import type { ViewState } from '../components/View.ts'

// =====================================================================
// 布局树模型与纯操作
// =====================================================================

export type Direction = 'horizontal' | 'vertical'
export type Edge = 'top' | 'bottom' | 'left' | 'right'
export type RegionKind = 'left' | 'main' | 'right'
export type SidebarKind = 'left' | 'right'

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

export type LayoutPart = RegionKind | 'ribbon' | 'statusbar'

export interface LayoutChange {
  parts: LayoutPart[] | 'all'
}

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
  root.children.forEach((child, index) => {
    const result = removeLeaf(child, leafId)
    if (result) {
      newChildren.push(result)
      newSizes.push(root.sizes[index])
    }
  })
  if (newChildren.length === 0) return null
  if (newChildren.length === 1) return newChildren[0]
  const total = newSizes.reduce((left, right) => left + right, 0)
  return {
    ...root,
    children: newChildren,
    sizes: newSizes.map((size) => size / total),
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
    return createSplit(direction, first ? [newTabs, root] : [root, newTabs])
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
    return root.id === tabsId ? { ...root, activeId: leafId } : root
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
// 可持久化状态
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
  /** Optional durable flush for stores that debounce writes to files. */
  flush?(): void | Promise<void>
}

export const STORAGE_KEY = 'cnote:workspace'
/** 拖拽到该宽度以下时，侧栏吸附为折叠状态。 */
export const SIDEBAR_COLLAPSE_THRESHOLD = 160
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

export function createPlaceholderTabs(): TabsNode {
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
  const candidate = value as Record<string, unknown>
  if (typeof candidate.id !== 'string' || candidate.type !== 'leaf') return false
  if (typeof candidate.view !== 'object' || candidate.view === null) return false
  const view = candidate.view as Record<string, unknown>
  return (
    typeof view.type === 'string' &&
    typeof view.title === 'string' &&
    (candidate.pinned === undefined || typeof candidate.pinned === 'boolean') &&
    (candidate.group === undefined || typeof candidate.group === 'string')
  )
}

function isTabsNode(value: unknown): value is TabsNode {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  return (
    candidate.type === 'tabs' &&
    typeof candidate.id === 'string' &&
    Array.isArray(candidate.children) &&
    candidate.children.length > 0 &&
    candidate.children.every(isLeafNode) &&
    typeof candidate.activeId === 'string'
  )
}

function isPaneNode(value: unknown): value is PaneNode {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  if (candidate.type === 'tabs') return isTabsNode(value)
  if (candidate.type !== 'split') return false
  return (
    typeof candidate.id === 'string' &&
    (candidate.direction === 'horizontal' || candidate.direction === 'vertical') &&
    Array.isArray(candidate.children) &&
    candidate.children.length > 0 &&
    candidate.children.every(isPaneNode) &&
    Array.isArray(candidate.sizes) &&
    candidate.sizes.every((size) => typeof size === 'number')
  )
}

function isRegionState(value: unknown): value is RegionState {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  return (
    isPaneNode(candidate.root) &&
    typeof candidate.width === 'number' &&
    typeof candidate.collapsed === 'boolean'
  )
}

function isStoredWorkspace(value: unknown): value is StoredWorkspace {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  const ribbon = candidate.ribbon as Record<string, unknown> | null
  return (
    isRegionState(candidate.main) &&
    isRegionState(candidate.left) &&
    isRegionState(candidate.right) &&
    typeof ribbon === 'object' &&
    ribbon !== null &&
    typeof ribbon.hiddenItems === 'object' &&
    typeof candidate.mtime === 'number'
  )
}

function isRootState(value: unknown): value is RootState {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  if (
    typeof candidate.active !== 'string' ||
    typeof candidate.workspaces !== 'object' ||
    candidate.workspaces === null
  ) return false
  const workspaces = candidate.workspaces as Record<string, unknown>
  const names = Object.keys(workspaces)
  return (
    names.length > 0 &&
    names.includes(candidate.active) &&
    names.every((name) => isStoredWorkspace(workspaces[name]))
  )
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
    // 浏览器隐私模式或配额不足时保留内存状态。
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
    root.active === name ? Object.keys(workspaces).sort()[0] : root.active
  return { workspaces, active }
}
