import { mountViews } from './views.ts';
import { Events } from '../events.ts';
import { View } from './view.ts';
import type { IconNode } from 'lucide';

// =====================================================================
// 树模型（纯函数）— split / tabs / leaf 递归布局树，不含任何 DOM
// =====================================================================

export type Direction = 'horizontal' | 'vertical';
export type Edge = 'top' | 'bottom' | 'left' | 'right';

export interface LeafView {
  type: string;
  title: string;
  state: unknown;
}

export interface LeafNode {
  id: string;
  type: 'leaf';
  view: LeafView;
}

export interface TabsNode {
  id: string;
  type: 'tabs';
  children: LeafNode[];
  activeId: string;
}

export interface SplitNode {
  id: string;
  type: 'split';
  direction: Direction;
  children: PaneNode[];
  sizes: number[];
}

export type PaneNode = SplitNode | TabsNode;

export function createLeaf(view: LeafView): LeafNode {
  return { id: crypto.randomUUID(), type: 'leaf', view: { ...view } };
}

export function createTabs(leaves: LeafNode[]): TabsNode {
  return {
    id: crypto.randomUUID(),
    type: 'tabs',
    children: leaves,
    activeId: leaves[0]?.id ?? '',
  };
}

export function createSplit(direction: Direction, children: PaneNode[]): SplitNode {
  const count = children.length;
  return {
    id: crypto.randomUUID(),
    type: 'split',
    direction,
    children,
    sizes: children.map(() => 1 / count),
  };
}

export function findTabsNode(root: PaneNode, tabsId: string): TabsNode | null {
  if (root.type === 'tabs') return root.id === tabsId ? root : null;
  for (const child of root.children) {
    const found = findTabsNode(child, tabsId);
    if (found) return found;
  }
  return null;
}

export function findLeafOwner(root: PaneNode, leafId: string): TabsNode | null {
  if (root.type === 'tabs') {
    return root.children.some((leaf) => leaf.id === leafId) ? root : null;
  }
  for (const child of root.children) {
    const found = findLeafOwner(child, leafId);
    if (found) return found;
  }
  return null;
}

export function findLeaf(root: PaneNode, leafId: string): LeafNode | null {
  const owner = findLeafOwner(root, leafId);
  return owner ? (owner.children.find((leaf) => leaf.id === leafId) ?? null) : null;
}

// Splits are never empty (removal prunes them), so depth-first descent
// always terminates at a tabs node.
export function findFirstTabs(root: PaneNode): TabsNode {
  return root.type === 'tabs' ? root : findFirstTabs(root.children[0]);
}

export function removeLeaf(root: PaneNode, leafId: string): PaneNode | null {
  if (root.type === 'tabs') {
    const children = root.children.filter((leaf) => leaf.id !== leafId);
    if (children.length === 0) return null;
    const activeId = root.activeId === leafId ? children[0].id : root.activeId;
    return { ...root, children, activeId };
  }
  const newChildren: PaneNode[] = [];
  const newSizes: number[] = [];
  root.children.forEach((child, i) => {
    const result = removeLeaf(child, leafId);
    if (result) {
      newChildren.push(result);
      newSizes.push(root.sizes[i]);
    }
  });
  if (newChildren.length === 0) return null;
  if (newChildren.length === 1) return newChildren[0];
  const total = newSizes.reduce((a, b) => a + b, 0);
  return { ...root, children: newChildren, sizes: newSizes.map((s) => s / total) };
}

export function insertLeafIntoTabs(
  root: PaneNode,
  tabsId: string,
  leaf: LeafNode,
  index: number,
): PaneNode {
  if (root.type === 'tabs') {
    if (root.id !== tabsId) return root;
    const children = [...root.children];
    children.splice(index, 0, leaf);
    return { ...root, children, activeId: leaf.id };
  }
  return {
    ...root,
    children: root.children.map((child) => insertLeafIntoTabs(child, tabsId, leaf, index)),
  };
}

export function splitTabs(
  root: PaneNode,
  targetTabsId: string,
  edge: Edge,
  leaf: LeafNode,
): PaneNode {
  if (root.type === 'tabs') {
    if (root.id !== targetTabsId) return root;
    const direction: Direction = edge === 'left' || edge === 'right' ? 'horizontal' : 'vertical';
    const newTabs = createTabs([leaf]);
    const first = edge === 'left' || edge === 'top';
    const children = first ? [newTabs, root] : [root, newTabs];
    return createSplit(direction, children);
  }
  return {
    ...root,
    children: root.children.map((child) => splitTabs(child, targetTabsId, edge, leaf)),
  };
}

export function reorderTab(
  root: PaneNode,
  tabsId: string,
  leafId: string,
  toIndex: number,
): PaneNode {
  if (root.type === 'tabs') {
    if (root.id !== tabsId) return root;
    const fromIndex = root.children.findIndex((leaf) => leaf.id === leafId);
    if (fromIndex === -1) return root;
    const children = [...root.children];
    const [moved] = children.splice(fromIndex, 1);
    const adjustedIndex = toIndex > fromIndex ? toIndex - 1 : toIndex;
    children.splice(adjustedIndex, 0, moved);
    return { ...root, children };
  }
  return { ...root, children: root.children.map((child) => reorderTab(child, tabsId, leafId, toIndex)) };
}

export function resizeSplit(root: PaneNode, splitId: string, sizes: number[]): PaneNode {
  if (root.type === 'split') {
    if (root.id === splitId) return { ...root, sizes };
    return { ...root, children: root.children.map((child) => resizeSplit(child, splitId, sizes)) };
  }
  return root;
}

export function activateTab(root: PaneNode, tabsId: string, leafId: string): PaneNode {
  if (root.type === 'tabs') {
    if (root.id !== tabsId) return root;
    return { ...root, activeId: leafId };
  }
  return { ...root, children: root.children.map((child) => activateTab(child, tabsId, leafId)) };
}

export function collectLeaves(root: PaneNode): LeafNode[] {
  if (root.type === 'tabs') return [...root.children];
  return root.children.flatMap((child) => collectLeaves(child));
}

export function updateLeaf(
  root: PaneNode,
  leafId: string,
  patch: Partial<LeafView>,
): PaneNode {
  if (root.type === 'tabs') {
    return {
      ...root,
      children: root.children.map((leaf) =>
        leaf.id === leafId ? { ...leaf, view: { ...leaf.view, ...patch } } : leaf,
      ),
    };
  }
  return { ...root, children: root.children.map((child) => updateLeaf(child, leafId, patch)) };
}

// =====================================================================
// 持久化 — RootState 结构、校验、localStorage 读写、工作区 CRUD（纯函数）
// =====================================================================

export interface RegionState {
  root: PaneNode;
  width: number;
  collapsed: boolean;
}

export interface RibbonState {
  hiddenItems: Record<string, boolean>;
}

export interface StoredWorkspace {
  main: RegionState;
  left: RegionState;
  right: RegionState;
  ribbon: RibbonState;
  mtime: number;
}

export interface RootState {
  workspaces: Record<string, StoredWorkspace>;
  active: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const STORAGE_KEY = 'cnote:workspace';
export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 600;
export const DEFAULT_WORKSPACE_NAME = 'default';
export const PLACEHOLDER_VIEW_TYPE = 'placeholder';

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function placeholderLeaf(title: string): LeafNode {
  return createLeaf({ type: PLACEHOLDER_VIEW_TYPE, title, state: null });
}

function buildDefaultRegion(titles: string[], width: number): RegionState {
  return { root: createTabs(titles.map(placeholderLeaf)), width, collapsed: false };
}

function buildDefaultWorkspace(): StoredWorkspace {
  return {
    left: buildDefaultRegion(['Files', 'Search'], 300),
    right: buildDefaultRegion(['Outline', 'Backlinks'], 300),
    main: buildDefaultRegion(['Untitled'], 0),
    ribbon: { hiddenItems: {} },
    mtime: 0,
  };
}

export function buildDefaultRootState(): RootState {
  return {
    workspaces: { [DEFAULT_WORKSPACE_NAME]: buildDefaultWorkspace() },
    active: DEFAULT_WORKSPACE_NAME,
  };
}

function isLeafNode(value: unknown): value is LeafNode {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || v.type !== 'leaf') return false;
  if (typeof v.view !== 'object' || v.view === null) return false;
  const view = v.view as Record<string, unknown>;
  return typeof view.type === 'string' && typeof view.title === 'string';
}

function isTabsNode(value: unknown): value is TabsNode {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    v.type === 'tabs' &&
    typeof v.id === 'string' &&
    Array.isArray(v.children) &&
    v.children.length > 0 &&
    v.children.every(isLeafNode) &&
    typeof v.activeId === 'string'
  );
}

function isPaneNode(value: unknown): value is PaneNode {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (v.type === 'tabs') return isTabsNode(value);
  if (v.type === 'split') {
    return (
      typeof v.id === 'string' &&
      (v.direction === 'horizontal' || v.direction === 'vertical') &&
      Array.isArray(v.children) &&
      v.children.length > 0 &&
      v.children.every(isPaneNode) &&
      Array.isArray(v.sizes) &&
      v.sizes.every((size) => typeof size === 'number')
    );
  }
  return false;
}

function isRegionState(value: unknown): value is RegionState {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return isPaneNode(v.root) && typeof v.width === 'number' && typeof v.collapsed === 'boolean';
}

function isStoredWorkspace(value: unknown): value is StoredWorkspace {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  const ribbon = v.ribbon as Record<string, unknown> | null;
  return (
    isRegionState(v.main) &&
    isRegionState(v.left) &&
    isRegionState(v.right) &&
    typeof ribbon === 'object' &&
    ribbon !== null &&
    typeof ribbon.hiddenItems === 'object' &&
    typeof v.mtime === 'number'
  );
}

function isRootState(value: unknown): value is RootState {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.active !== 'string' || typeof v.workspaces !== 'object' || v.workspaces === null) {
    return false;
  }
  const workspaces = v.workspaces as Record<string, unknown>;
  const names = Object.keys(workspaces);
  if (names.length === 0 || !names.includes(v.active)) return false;
  return names.every((name) => isStoredWorkspace(workspaces[name]));
}

export function loadState(storage: StorageLike): RootState {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return buildDefaultRootState();
    const parsed: unknown = JSON.parse(raw);
    return isRootState(parsed) ? parsed : buildDefaultRootState();
  } catch {
    return buildDefaultRootState();
  }
}

export function saveState(storage: StorageLike, state: RootState): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore write failures (e.g. private-browsing storage quota)
  }
}

export function getActiveWorkspace(root: RootState): StoredWorkspace {
  return root.workspaces[root.active];
}

export function activateWorkspaceState(root: RootState, name: string): RootState {
  if (!(name in root.workspaces)) {
    throw new Error(`Workspace "${name}" does not exist`);
  }
  return { ...root, active: name };
}

export function addWorkspaceState(root: RootState, name: string): RootState {
  if (!name || name in root.workspaces) {
    throw new Error(`Invalid or duplicate workspace name "${name}"`);
  }
  return {
    workspaces: { ...root.workspaces, [name]: buildDefaultWorkspace() },
    active: name,
  };
}

export function removeWorkspaceState(root: RootState, name: string): RootState {
  const names = Object.keys(root.workspaces);
  if (names.length <= 1) {
    throw new Error('Cannot delete the only remaining workspace');
  }
  if (!(name in root.workspaces)) {
    throw new Error(`Workspace "${name}" does not exist`);
  }
  const workspaces = { ...root.workspaces };
  delete workspaces[name];
  const active = root.active === name ? [...Object.keys(workspaces)].sort()[0] : root.active;
  return { workspaces, active };
}

// =====================================================================
// Workspace — 单一 Store + 对外 API（视图注册表 / leaf 操作 / 事件）
// =====================================================================

export type RegionKind = 'left' | 'main' | 'right';
export type SidebarKind = 'left' | 'right';

export interface LeafHandle {
  id: string;
  getTitle(): string;
  setTitle(title: string): void;
}

export type ViewFactory = (leaf: LeafHandle) => View;

export interface CreateLeafOptions {
  type: string;
  title: string;
  state?: unknown;
}

export type CreateLeafTarget = { region: RegionKind } | { split: Edge };

export interface RibbonAction {
  id: string;
  title: string;
  icon: IconNode;
  onClick: () => void;
}

// layout-change 的变更范围：视图层据此只重渲染受影响的部分，
// 折叠一个侧栏不会重建其余区域的 DOM。
export type LayoutPart = RegionKind | 'ribbon' | 'statusbar';

export interface LayoutChange {
  parts: LayoutPart[] | 'all';
}

export type WorkspaceEvents = {
  'active-leaf-change': (leafId: string) => void;
  'layout-change': (change: LayoutChange) => void;
};

const REGION_KINDS: RegionKind[] = ['left', 'main', 'right'];

export class Workspace extends Events<WorkspaceEvents> {
  private storage: StorageLike;
  private root: RootState;
  private factories = new Map<string, ViewFactory>();
  private instances = new Map<string, View>();
  private lastActiveTabs: Record<RegionKind, string | null> = { left: null, main: null, right: null };
  private statusText = { left: '', right: '' };
  private ribbonActions: RibbonAction[] = [];

  constructor(storage: StorageLike) {
    super();
    this.storage = storage;
    this.root = loadState(storage);
  }

  // ----- 视图注册表 -----

  registerView(type: string, factory: ViewFactory): void {
    if (this.factories.has(type)) {
      throw new Error(`View type "${type}" already registered`);
    }
    this.factories.set(type, factory);
    // 迟到注册也能生效：createWorkspace() 会立即渲染已恢复的布局，
    // 之后注册的视图类型靠这次重渲染替换掉占位内容。
    this.commit(false);
  }

  /** 注销视图类型：销毁该类型的所有实例，对应 leaf 退回占位；未注册则静默 */
  unregisterView(type: string): void {
    if (!this.factories.delete(type)) return;
    for (const leafId of [...this.instances.keys()]) {
      if (this.getLeaf(leafId)?.view.type === type) this.destroyInstance(leafId);
    }
    this.commit(false);
  }

  /** 添加 ribbon 动作；返回移除函数。重复 id 抛错 */
  addRibbonAction(action: RibbonAction): () => void {
    if (this.ribbonActions.some((a) => a.id === action.id)) {
      throw new Error(`Ribbon action "${action.id}" already exists`);
    }
    this.ribbonActions.push(action);
    this.commit(false, ['ribbon']);
    return () => {
      const index = this.ribbonActions.indexOf(action);
      if (index === -1) return;
      this.ribbonActions.splice(index, 1);
      this.commit(false, ['ribbon']);
    };
  }

  getRibbonActions(): readonly RibbonAction[] {
    return this.ribbonActions;
  }

  // 懒创建：leaf 首次被渲染为活动 tab 时由视图层调用。返回 null 表示该
  // 类型未注册（视图层据此渲染占位内容）。
  getOrCreateViewInstance(leafId: string): View | null {
    const existing = this.instances.get(leafId);
    if (existing) return existing;
    const leafNode = this.getLeaf(leafId);
    if (!leafNode) return null;
    const factory = this.factories.get(leafNode.view.type);
    if (!factory) return null;
    const handle: LeafHandle = {
      id: leafId,
      getTitle: () => this.getLeaf(leafId)?.view.title ?? '',
      setTitle: (title: string) => this.setLeafTitle(leafId, title),
    };
    const instance = factory(handle);
    this.instances.set(leafId, instance);
    instance.setState(leafNode.view.state);
    instance.onOpen();
    return instance;
  }

  private destroyInstance(leafId: string): void {
    const instance = this.instances.get(leafId);
    if (!instance) return;
    instance.destroy();
    this.instances.delete(leafId);
  }

  // ----- 查找 -----

  getLeaf(leafId: string): LeafNode | null {
    for (const kind of REGION_KINDS) {
      const found = findLeaf(getActiveWorkspace(this.root)[kind].root, leafId);
      if (found) return found;
    }
    return null;
  }

  listLeaves(): Array<{ id: string; region: RegionKind; view: LeafView }> {
    const result: Array<{ id: string; region: RegionKind; view: LeafView }> = [];
    const ws = getActiveWorkspace(this.root);
    for (const kind of REGION_KINDS) {
      for (const leaf of collectLeaves(ws[kind].root)) {
        result.push({ id: leaf.id, region: kind, view: leaf.view });
      }
    }
    return result;
  }

  private findLeafRegion(leafId: string): RegionKind | null {
    for (const kind of REGION_KINDS) {
      if (findLeafOwner(getActiveWorkspace(this.root)[kind].root, leafId)) return kind;
    }
    return null;
  }

  private activeTabsOf(kind: RegionKind): TabsNode {
    const regionRoot = getActiveWorkspace(this.root)[kind].root;
    const lastId = this.lastActiveTabs[kind];
    if (lastId) {
      const found = findTabsNode(regionRoot, lastId);
      if (found) return found;
    }
    return findFirstTabs(regionRoot);
  }

  // ----- leaf API -----

  createLeaf(options: CreateLeafOptions, target?: CreateLeafTarget): string {
    const leaf = createLeaf({ type: options.type, title: options.title, state: options.state ?? null });
    const ws = getActiveWorkspace(this.root);
    let kind: RegionKind = 'main';
    if (target && 'region' in target) kind = target.region;
    if (target && 'split' in target) {
      const tabs = this.activeTabsOf('main');
      ws.main.root = splitTabs(ws.main.root, tabs.id, target.split, leaf);
    } else {
      const tabs = this.activeTabsOf(kind);
      ws[kind].root = insertLeafIntoTabs(ws[kind].root, tabs.id, leaf, tabs.children.length);
    }
    this.lastActiveTabs[kind] = findLeafOwner(ws[kind].root, leaf.id)!.id;
    this.commit(true, [kind]);
    this.trigger('active-leaf-change', leaf.id);
    return leaf.id;
  }

  setActiveLeaf(leafId: string): void {
    const kind = this.findLeafRegion(leafId);
    if (!kind) return;
    const ws = getActiveWorkspace(this.root);
    const owner = findLeafOwner(ws[kind].root, leafId)!;
    ws[kind].root = activateTab(ws[kind].root, owner.id, leafId);
    const parts: LayoutPart[] = [kind];
    if (kind !== 'main' && ws[kind].collapsed) {
      ws[kind].collapsed = false;
      // 折叠钮图标随折叠状态翻转：左钮在 ribbon，右钮在主区标签条
      parts.push(kind === 'left' ? 'ribbon' : 'main');
    }
    this.lastActiveTabs[kind] = owner.id;
    this.commit(true, parts);
    this.trigger('active-leaf-change', leafId);
  }

  closeLeaf(leafId: string): void {
    const kind = this.findLeafRegion(leafId);
    if (!kind) return;
    const ws = getActiveWorkspace(this.root);
    const result = removeLeaf(ws[kind].root, leafId);
    // 关闭一个区域仅剩的 leaf 是刻意 no-op：RegionState.root 无法表示空树。
    if (!result) return;
    this.destroyInstance(leafId);
    ws[kind].root = result;
    this.commit(true, [kind]);
  }

  setLeafTitle(leafId: string, title: string): void {
    this.updateLeafView(leafId, { title });
  }

  /** 更新已打开 leaf 的持久化 view 数据，并同步已创建的运行时实例。 */
  updateLeafView(leafId: string, patch: Partial<LeafView>): void {
    const kind = this.findLeafRegion(leafId);
    if (!kind) return;
    const previous = this.getLeaf(leafId);
    if (!previous) return;
    const ws = getActiveWorkspace(this.root);
    ws[kind].root = updateLeaf(ws[kind].root, leafId, patch);
    if (patch.type !== undefined && patch.type !== previous.view.type) {
      this.destroyInstance(leafId);
    } else if ('state' in patch) {
      this.instances.get(leafId)?.setState(patch.state);
    }
    this.commit(true, [kind]);
  }

  // ----- 状态访问（视图层使用）-----

  getRegionState(kind: RegionKind): RegionState {
    return getActiveWorkspace(this.root)[kind];
  }

  getRibbonHiddenItems(): Record<string, boolean> {
    return getActiveWorkspace(this.root).ribbon.hiddenItems;
  }

  getStatusText(): { left: string; right: string } {
    return { ...this.statusText };
  }

  getWorkspaceNames(): string[] {
    return Object.keys(this.root.workspaces).sort();
  }

  getActiveWorkspaceName(): string {
    return this.root.active;
  }

  // ----- 提交 -----

  // persist=false 用于拖拽过程中的瞬时状态（重渲染但不写 localStorage）。
  // parts 声明本次变更影响的范围，视图层据此做局部重渲染。
  private commit(persist = true, parts: LayoutPart[] | 'all' = 'all'): void {
    if (persist) {
      this.harvestViewStates();
      getActiveWorkspace(this.root).mtime = Date.now();
      saveState(this.storage, this.root);
    }
    const change: LayoutChange = { parts };
    this.trigger('layout-change', change);
  }

  private harvestViewStates(): void {
    const ws = getActiveWorkspace(this.root);
    for (const [leafId, instance] of this.instances) {
      const state = instance.getState();
      if (state === undefined) continue;
      const kind = this.findLeafRegion(leafId);
      if (!kind) continue;
      ws[kind].root = updateLeaf(ws[kind].root, leafId, { state });
    }
  }

  // ----- 视图层手势 -----

  addPlaceholderLeaf(tabsId: string): void {
    const kind = this.findTabsRegion(tabsId);
    if (!kind) return;
    const ws = getActiveWorkspace(this.root);
    const tabs = findTabsNode(ws[kind].root, tabsId)!;
    const leaf = createLeaf({
      type: PLACEHOLDER_VIEW_TYPE,
      title: `Untitled ${tabs.children.length + 1}`,
      state: null,
    });
    ws[kind].root = insertLeafIntoTabs(ws[kind].root, tabsId, leaf, tabs.children.length);
    this.lastActiveTabs[kind] = tabsId;
    this.commit(true, [kind]);
    this.trigger('active-leaf-change', leaf.id);
  }

  private findTabsRegion(tabsId: string): RegionKind | null {
    for (const kind of REGION_KINDS) {
      if (findTabsNode(getActiveWorkspace(this.root)[kind].root, tabsId)) return kind;
    }
    return null;
  }

  moveLeaf(leafId: string, targetTabsId: string, index: number): void {
    const sourceKind = this.findLeafRegion(leafId);
    const targetKind = this.findTabsRegion(targetTabsId);
    if (!sourceKind || !targetKind) return;
    const ws = getActiveWorkspace(this.root);
    const owner = findLeafOwner(ws[sourceKind].root, leafId)!;
    if (owner.id === targetTabsId) {
      ws[sourceKind].root = reorderTab(ws[sourceKind].root, targetTabsId, leafId, index);
      this.commit(true, [sourceKind]);
      return;
    }
    const leaf = findLeaf(ws[sourceKind].root, leafId)!;
    const removed = removeLeaf(ws[sourceKind].root, leafId);
    if (!removed) return; // 把一个区域仅剩的 leaf 移走会让该区域空树，no-op
    // 先在"移除后"的树上确认目标组还存在（防御：目标组理论上不会因这次
    // 移除被剪枝——那只发生在目标就是源组自身时，而那走的是上面的重排分支）
    const targetTree = targetKind === sourceKind ? removed : ws[targetKind].root;
    const targetNow = findTabsNode(targetTree, targetTabsId);
    if (!targetNow) return;
    ws[sourceKind].root = removed;
    const clamped = Math.min(index, targetNow.children.length);
    ws[targetKind].root = insertLeafIntoTabs(ws[targetKind].root, targetTabsId, leaf, clamped);
    this.lastActiveTabs[targetKind] = targetTabsId;
    this.commit(true, sourceKind === targetKind ? [sourceKind] : [sourceKind, targetKind]);
    this.trigger('active-leaf-change', leafId);
  }

  splitLeaf(leafId: string, targetTabsId: string, edge: Edge): void {
    const sourceKind = this.findLeafRegion(leafId);
    const targetKind = this.findTabsRegion(targetTabsId);
    if (!sourceKind || !targetKind) return;
    const ws = getActiveWorkspace(this.root);
    const leaf = findLeaf(ws[sourceKind].root, leafId)!;
    const removed = removeLeaf(ws[sourceKind].root, leafId);
    if (!removed) return;
    const targetTree = targetKind === sourceKind ? removed : ws[targetKind].root;
    if (!findTabsNode(targetTree, targetTabsId)) return;
    ws[sourceKind].root = removed;
    ws[targetKind].root = splitTabs(ws[targetKind].root, targetTabsId, edge, leaf);
    this.lastActiveTabs[targetKind] = findLeafOwner(ws[targetKind].root, leafId)!.id;
    this.commit(true, sourceKind === targetKind ? [sourceKind] : [sourceKind, targetKind]);
    this.trigger('active-leaf-change', leafId);
  }

  resizeSplitIn(kind: RegionKind, splitId: string, sizes: number[], persist = true): void {
    const ws = getActiveWorkspace(this.root);
    ws[kind].root = resizeSplit(ws[kind].root, splitId, sizes);
    this.commit(persist, [kind]);
  }

  setSidebarWidth(kind: SidebarKind, width: number): void {
    getActiveWorkspace(this.root)[kind].width = clamp(width, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH);
    this.commit(true, [kind]);
  }

  toggleSidebar(kind: SidebarKind): void {
    const region = getActiveWorkspace(this.root)[kind];
    region.collapsed = !region.collapsed;
    // 折叠钮图标随折叠状态翻转：左钮在 ribbon，右钮在主区标签条
    this.commit(true, [kind, kind === 'left' ? 'ribbon' : 'main']);
  }

  setRibbonItemHidden(id: string, hidden: boolean): void {
    getActiveWorkspace(this.root).ribbon.hiddenItems[id] = hidden;
    this.commit(true, ['ribbon']);
  }

  // 状态栏文本是临时状态：触发重渲染但不持久化。
  setStatusBar(side: 'left' | 'right', text: string): void {
    this.statusText[side] = text;
    this.commit(false, ['statusbar']);
  }

  // ----- 多工作区 -----

  switchWorkspace(name: string): void {
    if (name === this.root.active) return;
    this.harvestViewStates(); // 先把当前视图状态收进当前工作区
    this.destroyAllInstances();
    this.root = activateWorkspaceState(this.root, name);
    this.lastActiveTabs = { left: null, main: null, right: null };
    this.commit();
  }

  addWorkspace(name: string): void {
    this.harvestViewStates();
    this.destroyAllInstances();
    this.root = addWorkspaceState(this.root, name);
    this.lastActiveTabs = { left: null, main: null, right: null };
    this.commit();
  }

  deleteWorkspace(name: string): void {
    const wasActive = this.root.active === name;
    this.root = removeWorkspaceState(this.root, name);
    if (wasActive) {
      this.destroyAllInstances();
      this.lastActiveTabs = { left: null, main: null, right: null };
    }
    this.commit();
  }

  private destroyAllInstances(): void {
    for (const leafId of [...this.instances.keys()]) this.destroyInstance(leafId);
  }
}

// =====================================================================
// 入口 — 创建 Store 并挂载视图层
// =====================================================================

export function createWorkspace(container: HTMLElement, storage: StorageLike): Workspace {
  const workspace = new Workspace(storage);
  mountViews(workspace, container);
  return workspace;
}
