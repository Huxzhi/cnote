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
