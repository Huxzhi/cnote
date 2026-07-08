# Workspace v3 Implementation Plan (two-file rewrite + public leaf API)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rewrite the workspace container as two files (`workspace.ts` pure logic, `views.ts` all DOM) with a single store, unidirectional data flow, and a public view-registry/leaf API — full feature parity with v2.

**Architecture:** `workspace.ts` holds the tree model (pure functions), persistence, and the `Workspace` class (single `RootState` store + public API + events). `views.ts` renders state to DOM and translates gestures into `Workspace` method calls; it holds no layout state. Every mutation commits through the store, persists, and triggers a full re-render; view-instance elements are cached in a Map and re-attached, never rebuilt.

**Tech Stack:** Vite + TypeScript, native DOM, no new dependencies. `node --test` for all pure logic; DOM/drag verified manually via `npm run dev`.

Reference spec: `docs/superpowers/specs/2026-07-08-workspace-v3-design.md`

## Global Constraints

- No new npm dependencies.
- tsconfig rules: `noUnusedLocals`, `noUnusedParameters`, `erasableSyntaxOnly`, `noFallthroughCasesInSwitch`; imports use explicit `.ts` extensions; tests are NOT type-checked (`include: ["src"]`).
- Storage key `cnote:workspace`; sidebar clamp `[200, 600]`; `MIN_PANE_FRACTION = 0.1`.
- `workspace.css` is **not modified** — v3 views reuse the exact v2 class names.
- Old v2 files stay on disk (and old tests keep passing) until Task 7 deletes them; `src/main.ts` switches to the new entry in Task 5.
- Import cycle discipline: `workspace.ts` imports `mountViews` from `views.ts` (runtime); `views.ts` imports from `workspace.ts` only types plus `clamp`/`SIDEBAR_MIN_WIDTH`/`SIDEBAR_MAX_WIDTH`. Neither file executes anything at module top level, so the ESM cycle is safe (also in Node, where `views.ts` merely being imported must not touch `document`).
- Old persisted layouts (v2 leaf shape `state: {type, state:{title}}`) fail the v3 validator and silently reset to the default layout — accepted.

---

### Task 1: workspace.ts — tree model (pure functions)

**Files:**
- Create: `src/workspace/workspace.ts`
- Create: `test/workspace.test.ts`

**Interfaces:**
- Produces: `Direction`, `Edge`, `LeafView`, `LeafNode`, `TabsNode`, `SplitNode`, `PaneNode`, `createLeaf(view: LeafView): LeafNode`, `createTabs(leaves: LeafNode[]): TabsNode`, `createSplit(direction, children): SplitNode`, `findTabsNode(root, tabsId): TabsNode | null`, `findLeafOwner(root, leafId): TabsNode | null`, `findLeaf(root, leafId): LeafNode | null`, `findFirstTabs(root): TabsNode`, `removeLeaf(root, leafId): PaneNode | null`, `insertLeafIntoTabs(root, tabsId, leaf, index): PaneNode`, `splitTabs(root, targetTabsId, edge, leaf): PaneNode`, `reorderTab(root, tabsId, leafId, toIndex): PaneNode`, `resizeSplit(root, splitId, sizes): PaneNode`, `activateTab(root, tabsId, leafId): PaneNode`, `updateLeaf(root, leafId, patch: Partial<LeafView>): PaneNode`. Tasks 2–6 consume these.

- [ ] **Step 1: Write the failing tests**

Create `test/workspace.test.ts`:

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createLeaf,
  createTabs,
  createSplit,
  findTabsNode,
  findLeafOwner,
  findLeaf,
  findFirstTabs,
  removeLeaf,
  insertLeafIntoTabs,
  splitTabs,
  reorderTab,
  resizeSplit,
  activateTab,
  updateLeaf,
} from '../src/workspace/workspace.ts';

function leaf(title) {
  return createLeaf({ type: 'placeholder', title, state: null });
}

test('createLeaf produces a unique-id leaf carrying its view payload', () => {
  const a = leaf('Files');
  const b = leaf('Files');
  assert.equal(a.type, 'leaf');
  assert.deepEqual(a.view, { type: 'placeholder', title: 'Files', state: null });
  assert.notEqual(a.id, b.id);
});

test('createTabs activates the first leaf; createSplit assigns equal sizes', () => {
  const l = leaf('A');
  const tabs = createTabs([l]);
  assert.equal(tabs.activeId, l.id);
  const split = createSplit('horizontal', [tabs, createTabs([leaf('B')])]);
  assert.deepEqual(split.sizes, [0.5, 0.5]);
});

test('findTabsNode / findLeafOwner / findLeaf / findFirstTabs locate nodes in nested trees', () => {
  const lA = leaf('A');
  const lB = leaf('B');
  const tabsA = createTabs([lA]);
  const tabsB = createTabs([lB]);
  const root = createSplit('horizontal', [tabsA, createSplit('vertical', [tabsB, createTabs([leaf('C')])])]);
  assert.equal(findTabsNode(root, tabsB.id), tabsB);
  assert.equal(findTabsNode(root, 'missing'), null);
  assert.equal(findLeafOwner(root, lB.id), tabsB);
  assert.equal(findLeaf(root, lB.id), lB);
  assert.equal(findLeaf(root, 'missing'), null);
  assert.equal(findFirstTabs(root), tabsA);
});

test('removeLeaf drops the leaf, reassigns active, prunes empties, collapses single-child splits, renormalizes sizes', () => {
  const lA = leaf('A');
  const lB = leaf('B');
  const twoTabs = createTabs([lA, lB]);
  const afterDrop = removeLeaf(twoTabs, lA.id);
  assert.equal(afterDrop.children.length, 1);
  assert.equal(afterDrop.activeId, lB.id);

  const lC = leaf('C');
  const root3 = createSplit('horizontal', [createTabs([lA]), createTabs([lB]), createTabs([lC])]);
  const pruned = removeLeaf(root3, lA.id);
  assert.equal(pruned.children.length, 2);
  assert.ok(Math.abs(pruned.sizes[0] - 0.5) < 1e-9);

  const root2 = createSplit('horizontal', [createTabs([lA]), createTabs([lB])]);
  const collapsed = removeLeaf(root2, lA.id);
  assert.equal(collapsed.type, 'tabs');

  assert.equal(removeLeaf(createTabs([lA]), lA.id), null);
});

test('insertLeafIntoTabs inserts at index and activates', () => {
  const lA = leaf('A');
  const lC = leaf('C');
  const tabs = createTabs([lA, lC]);
  const lB = leaf('B');
  const result = insertLeafIntoTabs(tabs, tabs.id, lB, 1);
  assert.deepEqual(result.children.map((l) => l.id), [lA.id, lB.id, lC.id]);
  assert.equal(result.activeId, lB.id);
});

test('splitTabs wraps the target, ordering by edge and choosing direction', () => {
  const existing = createTabs([leaf('E')]);
  const moved = leaf('M');
  const right = splitTabs(existing, existing.id, 'right', moved);
  assert.equal(right.direction, 'horizontal');
  assert.equal(right.children[0].id, existing.id);
  assert.equal(right.children[1].children[0].id, moved.id);
  const top = splitTabs(existing, existing.id, 'top', moved);
  assert.equal(top.direction, 'vertical');
  assert.equal(top.children[0].children[0].id, moved.id);
});

test('reorderTab moves within a group; resizeSplit replaces sizes; activateTab targets one group', () => {
  const lA = leaf('A');
  const lB = leaf('B');
  const lC = leaf('C');
  const tabs = createTabs([lA, lB, lC]);
  const reordered = reorderTab(tabs, tabs.id, lA.id, 3);
  assert.deepEqual(reordered.children.map((l) => l.id), [lB.id, lC.id, lA.id]);

  const split = createSplit('horizontal', [createTabs([lA]), createTabs([lB])]);
  assert.deepEqual(resizeSplit(split, split.id, [0.3, 0.7]).sizes, [0.3, 0.7]);

  const tabsB = createTabs([lB, lC]);
  const root = createSplit('horizontal', [createTabs([lA]), tabsB]);
  const activated = activateTab(root, tabsB.id, lC.id);
  assert.equal(activated.children[1].activeId, lC.id);
  assert.equal(activated.children[0].activeId, lA.id);
});

test('updateLeaf patches only the target leaf view', () => {
  const lA = leaf('A');
  const lB = leaf('B');
  const root = createSplit('horizontal', [createTabs([lA]), createTabs([lB])]);
  const updated = updateLeaf(root, lB.id, { title: 'B2', state: { x: 1 } });
  assert.equal(findLeaf(updated, lB.id).view.title, 'B2');
  assert.deepEqual(findLeaf(updated, lB.id).view.state, { x: 1 });
  assert.equal(findLeaf(updated, lB.id).view.type, 'placeholder');
  assert.equal(findLeaf(updated, lA.id).view.title, 'A');
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test test/workspace.test.ts`
Expected: FAIL — `Cannot find module '.../src/workspace/workspace.ts'`.

- [ ] **Step 3: Implement the tree-model section**

Create `src/workspace/workspace.ts`:

```ts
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
```

- [ ] **Step 4: Run to verify pass**

Run: `node --test test/workspace.test.ts`
Expected: PASS — 8 pass, 0 fail. Also run `npm test` (old suites still pass alongside).

- [ ] **Step 5: Commit**

```bash
git add src/workspace/workspace.ts test/workspace.test.ts
git commit -m "v3: add pure tree model in workspace.ts"
```

---

### Task 2: workspace.ts — persistence + workspace CRUD (pure)

**Files:**
- Modify: `src/workspace/workspace.ts` (append a section)
- Modify: `test/workspace.test.ts` (append tests)

**Interfaces:**
- Consumes: Task 1's tree types/constructors.
- Produces: `RegionState`, `RibbonState`, `StoredWorkspace`, `RootState`, `StorageLike`, `STORAGE_KEY`, `SIDEBAR_MIN_WIDTH`, `SIDEBAR_MAX_WIDTH`, `DEFAULT_WORKSPACE_NAME`, `PLACEHOLDER_VIEW_TYPE`, `clamp(v, min, max)`, `buildDefaultRootState(): RootState`, `loadState(storage): RootState`, `saveState(storage, state): void`, `getActiveWorkspace(root): StoredWorkspace`, `activateWorkspaceState(root, name): RootState`, `addWorkspaceState(root, name): RootState`, `removeWorkspaceState(root, name): RootState`. Tasks 3–4 consume these.

- [ ] **Step 1: Append failing tests**

Append to `test/workspace.test.ts` (extend the existing import list from `'../src/workspace/workspace.ts'` with: `clamp`, `loadState`, `saveState`, `buildDefaultRootState`, `getActiveWorkspace`, `activateWorkspaceState`, `addWorkspaceState`, `removeWorkspaceState`, `STORAGE_KEY`, `SIDEBAR_MIN_WIDTH`, `SIDEBAR_MAX_WIDTH`, `DEFAULT_WORKSPACE_NAME`, `PLACEHOLDER_VIEW_TYPE`):

```ts
class MemoryStorage {
  store = new Map();
  getItem(key) { return this.store.has(key) ? this.store.get(key) : null; }
  setItem(key, value) { this.store.set(key, value); }
}

test('clamp restricts to range', () => {
  assert.equal(clamp(250, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH), 250);
  assert.equal(clamp(50, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH), 200);
  assert.equal(clamp(9999, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH), 600);
});

test('buildDefaultRootState shape: default workspace, placeholder leaves', () => {
  const root = buildDefaultRootState();
  assert.equal(root.active, DEFAULT_WORKSPACE_NAME);
  const ws = root.workspaces[DEFAULT_WORKSPACE_NAME];
  assert.equal(ws.left.width, 300);
  assert.equal(findFirstTabs(ws.main.root).children[0].view.type, PLACEHOLDER_VIEW_TYPE);
  assert.equal(findFirstTabs(ws.main.root).children[0].view.title, 'Untitled');
});

test('loadState falls back to defaults on empty / invalid JSON / invalid shape', () => {
  assert.equal(loadState(new MemoryStorage()).active, DEFAULT_WORKSPACE_NAME);
  const bad = new MemoryStorage();
  bad.setItem(STORAGE_KEY, '{nope');
  assert.equal(loadState(bad).active, DEFAULT_WORKSPACE_NAME);
  const wrongShape = new MemoryStorage();
  wrongShape.setItem(STORAGE_KEY, JSON.stringify({ workspaces: {}, active: 'x' }));
  assert.equal(loadState(wrongShape).active, DEFAULT_WORKSPACE_NAME);
});

test('saveState/loadState round-trips a valid state', () => {
  const storage = new MemoryStorage();
  const modified = activateWorkspaceState(
    addWorkspaceState(buildDefaultRootState(), 'work'),
    DEFAULT_WORKSPACE_NAME,
  );
  saveState(storage, modified);
  assert.deepEqual(loadState(storage), modified);
});

test('workspace CRUD pure functions', () => {
  const base = buildDefaultRootState();
  assert.equal(getActiveWorkspace(base), base.workspaces[DEFAULT_WORKSPACE_NAME]);

  const withWork = addWorkspaceState(base, 'work');
  assert.equal(withWork.active, 'work');
  assert.throws(() => addWorkspaceState(withWork, 'work'));
  assert.throws(() => addWorkspaceState(withWork, ''));

  assert.equal(activateWorkspaceState(withWork, DEFAULT_WORKSPACE_NAME).active, DEFAULT_WORKSPACE_NAME);
  assert.throws(() => activateWorkspaceState(base, 'missing'));

  const deleted = removeWorkspaceState(withWork, 'work');
  assert.ok(!('work' in deleted.workspaces));
  assert.equal(deleted.active, DEFAULT_WORKSPACE_NAME);
  assert.throws(() => removeWorkspaceState(base, DEFAULT_WORKSPACE_NAME));
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test test/workspace.test.ts`
Expected: FAIL — new names not exported yet.

- [ ] **Step 3: Append the persistence section to `workspace.ts`**

```ts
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
```

- [ ] **Step 4: Run to verify pass**

Run: `node --test test/workspace.test.ts`
Expected: PASS — 13 pass, 0 fail.

- [ ] **Step 5: Commit**

```bash
git add src/workspace/workspace.ts test/workspace.test.ts
git commit -m "v3: add persistence and workspace CRUD to workspace.ts"
```

---

### Task 3: Workspace class — registry, leaf API, events, harvest

**Files:**
- Modify: `src/workspace/workspace.ts` (append the class; NOT yet the `createWorkspace` entry — that lands in Task 4 with the views stub)
- Modify: `test/workspace.test.ts` (append tests)

**Interfaces:**
- Consumes: everything from Tasks 1–2.
- Produces: `RegionKind = 'left' | 'main' | 'right'`, `SidebarKind = 'left' | 'right'`, `LeafHandle { id; getTitle(); setTitle(title) }`, `ViewInstance { el: HTMLElement; setState?; getState?; destroy? }`, `ViewFactory = (leaf: LeafHandle) => ViewInstance`, `CreateLeafOptions { type; title; state? }`, `CreateLeafTarget = { region: RegionKind } | { split: Edge }`, and `class Workspace` with: `constructor(storage: StorageLike)`, `on('active-leaf-change', (leafId: string) => void): () => void`, `on('layout-change', () => void): () => void`, `registerView(type, factory): void`, `getOrCreateViewInstance(leafId): ViewInstance | null`, `getLeaf(leafId): LeafNode | null`, `createLeaf(options, target?): string`, `setActiveLeaf(leafId): void`, `closeLeaf(leafId): void`, `setLeafTitle(leafId, title): void`, `getRegionState(kind): RegionState`, `getRibbonHiddenItems(): Record<string, boolean>`, `getStatusText(): { left: string; right: string }`, `getWorkspaceNames(): string[]`, `getActiveWorkspaceName(): string`. Task 4 appends more methods to this same class; Tasks 5–6 (views) consume both.

- [ ] **Step 1: Append failing tests**

Append to `test/workspace.test.ts` (add `Workspace` to the import list):

```ts
function makeWs() {
  const storage = new MemoryStorage();
  return { ws: new Workspace(storage), storage };
}

test('registerView rejects duplicate types', () => {
  const { ws } = makeWs();
  ws.registerView('markdown', () => ({ el: {} }));
  assert.throws(() => ws.registerView('markdown', () => ({ el: {} })));
});

test('createLeaf default: appended to main active group and activated; emits active-leaf-change', () => {
  const { ws } = makeWs();
  const events = [];
  ws.on('active-leaf-change', (id) => events.push(id));
  const id = ws.createLeaf({ type: 'markdown', title: 'a.md', state: { f: 'a' } });
  const mainTabs = findFirstTabs(ws.getRegionState('main').root);
  assert.equal(mainTabs.activeId, id);
  assert.deepEqual(ws.getLeaf(id).view, { type: 'markdown', title: 'a.md', state: { f: 'a' } });
  assert.deepEqual(events, [id]);
});

test('createLeaf target {region} and {split}', () => {
  const { ws } = makeWs();
  const rightId = ws.createLeaf({ type: 'outline', title: 'o' }, { region: 'right' });
  assert.equal(findFirstTabs(ws.getRegionState('right').root).activeId, rightId);

  const splitId = ws.createLeaf({ type: 'markdown', title: 'b' }, { split: 'right' });
  const mainRoot = ws.getRegionState('main').root;
  assert.equal(mainRoot.type, 'split');
  assert.equal(mainRoot.direction, 'horizontal');
  assert.equal(mainRoot.children[1].children[0].id, splitId);
});

test('lastActiveTabs: after a split, default createLeaf lands in the new group', () => {
  const { ws } = makeWs();
  const splitId = ws.createLeaf({ type: 'markdown', title: 'b' }, { split: 'right' });
  const next = ws.createLeaf({ type: 'markdown', title: 'c' });
  const mainRoot = ws.getRegionState('main').root;
  const owner = findLeafOwner(mainRoot, next);
  assert.ok(owner.children.some((l) => l.id === splitId));
});

test('setActiveLeaf activates the tab, expands a collapsed sidebar, emits', () => {
  const { ws } = makeWs();
  const leftTabs = findFirstTabs(ws.getRegionState('left').root);
  const second = leftTabs.children[1];
  ws.getRegionState('left').collapsed = true;
  const events = [];
  ws.on('active-leaf-change', (id) => events.push(id));
  ws.setActiveLeaf(second.id);
  assert.equal(findFirstTabs(ws.getRegionState('left').root).activeId, second.id);
  assert.equal(ws.getRegionState('left').collapsed, false);
  assert.deepEqual(events, [second.id]);
});

test('closeLeaf destroys the instance and removes the leaf; last leaf is a no-op', () => {
  const { ws } = makeWs();
  let destroyed = 0;
  ws.registerView('markdown', () => ({ el: {}, destroy: () => { destroyed += 1; } }));
  const id = ws.createLeaf({ type: 'markdown', title: 'a' });
  ws.getOrCreateViewInstance(id);
  ws.closeLeaf(id);
  assert.equal(destroyed, 1);
  assert.equal(ws.getLeaf(id), null);

  const only = findFirstTabs(ws.getRegionState('main').root).children[0];
  ws.closeLeaf(only.id);
  assert.ok(ws.getLeaf(only.id)); // still there
});

test('setLeafTitle updates the leaf and persists', () => {
  const { ws, storage } = makeWs();
  const id = ws.createLeaf({ type: 'markdown', title: 'old' });
  ws.setLeafTitle(id, 'new');
  assert.equal(ws.getLeaf(id).view.title, 'new');
  const reloaded = new Workspace(storage);
  assert.equal(reloaded.getLeaf(id).view.title, 'new');
});

test('getOrCreateViewInstance: lazy, cached, calls setState, null when unregistered', () => {
  const { ws } = makeWs();
  const stateCalls = [];
  let created = 0;
  ws.registerView('markdown', (handle) => {
    created += 1;
    return { el: {}, setState: (s) => stateCalls.push([handle.id, s]) };
  });
  const id = ws.createLeaf({ type: 'markdown', title: 'a', state: { f: 1 } });
  const inst1 = ws.getOrCreateViewInstance(id);
  const inst2 = ws.getOrCreateViewInstance(id);
  assert.equal(inst1, inst2);
  assert.equal(created, 1);
  assert.deepEqual(stateCalls, [[id, { f: 1 }]]);

  const phId = findFirstTabs(ws.getRegionState('left').root).children[0].id;
  assert.equal(ws.getOrCreateViewInstance(phId), null);
});

test('LeafHandle getTitle/setTitle work through the tree', () => {
  const { ws } = makeWs();
  let handleRef;
  ws.registerView('markdown', (handle) => {
    handleRef = handle;
    return { el: {} };
  });
  const id = ws.createLeaf({ type: 'markdown', title: 't1' });
  ws.getOrCreateViewInstance(id);
  assert.equal(handleRef.getTitle(), 't1');
  handleRef.setTitle('t2');
  assert.equal(ws.getLeaf(id).view.title, 't2');
});

test('persistence harvests getState from instantiated views on commit', () => {
  const { ws, storage } = makeWs();
  let current = { pos: 1 };
  ws.registerView('markdown', () => ({ el: {}, getState: () => current }));
  const id = ws.createLeaf({ type: 'markdown', title: 'a', state: { pos: 0 } });
  ws.getOrCreateViewInstance(id);
  current = { pos: 42 };
  ws.setLeafTitle(id, 'a'); // any mutation triggers a commit
  const reloaded = new Workspace(storage);
  assert.deepEqual(reloaded.getLeaf(id).view.state, { pos: 42 });
});

test('on() returns an unsubscribe function', () => {
  const { ws } = makeWs();
  let layouts = 0;
  const off = ws.on('layout-change', () => { layouts += 1; });
  ws.createLeaf({ type: 'x', title: 'a' });
  const after = layouts;
  off();
  ws.createLeaf({ type: 'x', title: 'b' });
  assert.equal(layouts, after);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test test/workspace.test.ts`
Expected: FAIL — `Workspace` not exported.

- [ ] **Step 3: Append the class to `workspace.ts`**

```ts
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

export interface ViewInstance {
  el: HTMLElement;
  setState?(state: unknown): void;
  getState?(): unknown;
  destroy?(): void;
}

export type ViewFactory = (leaf: LeafHandle) => ViewInstance;

export interface CreateLeafOptions {
  type: string;
  title: string;
  state?: unknown;
}

export type CreateLeafTarget = { region: RegionKind } | { split: Edge };

const REGION_KINDS: RegionKind[] = ['left', 'main', 'right'];

export class Workspace {
  private storage: StorageLike;
  private root: RootState;
  private factories = new Map<string, ViewFactory>();
  private instances = new Map<string, ViewInstance>();
  private lastActiveTabs: Record<RegionKind, string | null> = { left: null, main: null, right: null };
  private statusText = { left: '', right: '' };
  private activeLeafListeners = new Set<(leafId: string) => void>();
  private layoutListeners = new Set<() => void>();

  constructor(storage: StorageLike) {
    this.storage = storage;
    this.root = loadState(storage);
  }

  // ----- 事件 -----

  on(event: 'active-leaf-change', listener: (leafId: string) => void): () => void;
  on(event: 'layout-change', listener: () => void): () => void;
  on(
    event: 'active-leaf-change' | 'layout-change',
    listener: ((leafId: string) => void) | (() => void),
  ): () => void {
    if (event === 'active-leaf-change') {
      const l = listener as (leafId: string) => void;
      this.activeLeafListeners.add(l);
      return () => {
        this.activeLeafListeners.delete(l);
      };
    }
    const l = listener as () => void;
    this.layoutListeners.add(l);
    return () => {
      this.layoutListeners.delete(l);
    };
  }

  private emitActiveLeaf(leafId: string): void {
    for (const listener of this.activeLeafListeners) listener(leafId);
  }

  // ----- 视图注册表 -----

  registerView(type: string, factory: ViewFactory): void {
    if (this.factories.has(type)) {
      throw new Error(`View type "${type}" already registered`);
    }
    this.factories.set(type, factory);
  }

  // 懒创建：leaf 首次被渲染为活动 tab 时由视图层调用。返回 null 表示该
  // 类型未注册（视图层据此渲染占位内容）。
  getOrCreateViewInstance(leafId: string): ViewInstance | null {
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
    instance.setState?.(leafNode.view.state);
    return instance;
  }

  private destroyInstance(leafId: string): void {
    const instance = this.instances.get(leafId);
    if (!instance) return;
    instance.destroy?.();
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
    this.commit();
    this.emitActiveLeaf(leaf.id);
    return leaf.id;
  }

  setActiveLeaf(leafId: string): void {
    const kind = this.findLeafRegion(leafId);
    if (!kind) return;
    const ws = getActiveWorkspace(this.root);
    const owner = findLeafOwner(ws[kind].root, leafId)!;
    ws[kind].root = activateTab(ws[kind].root, owner.id, leafId);
    if (kind !== 'main' && ws[kind].collapsed) ws[kind].collapsed = false;
    this.lastActiveTabs[kind] = owner.id;
    this.commit();
    this.emitActiveLeaf(leafId);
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
    this.commit();
  }

  setLeafTitle(leafId: string, title: string): void {
    const kind = this.findLeafRegion(leafId);
    if (!kind) return;
    const ws = getActiveWorkspace(this.root);
    ws[kind].root = updateLeaf(ws[kind].root, leafId, { title });
    this.commit();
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
  private commit(persist = true): void {
    if (persist) {
      this.harvestViewStates();
      getActiveWorkspace(this.root).mtime = Date.now();
      saveState(this.storage, this.root);
    }
    for (const listener of this.layoutListeners) listener();
  }

  private harvestViewStates(): void {
    const ws = getActiveWorkspace(this.root);
    for (const [leafId, instance] of this.instances) {
      if (!instance.getState) continue;
      const kind = this.findLeafRegion(leafId);
      if (!kind) continue;
      ws[kind].root = updateLeaf(ws[kind].root, leafId, { state: instance.getState() });
    }
  }
}
```

- [ ] **Step 4: Run to verify pass**

Run: `node --test test/workspace.test.ts`
Expected: PASS — 24 pass, 0 fail. (`{ split: 'right' }` in the lastActiveTabs test relies on `createLeaf`'s split branch keeping `kind === 'main'`.)

- [ ] **Step 5: Commit**

```bash
git add src/workspace/workspace.ts test/workspace.test.ts
git commit -m "v3: add Workspace class core (registry, leaf API, events, harvest)"
```

---

### Task 4: Workspace class — gestures, workspace management, createWorkspace entry

**Files:**
- Modify: `src/workspace/workspace.ts` (append methods inside the class + entry function at file end)
- Create: `src/workspace/views.ts` (stub only; real implementation in Task 5)
- Modify: `test/workspace.test.ts` (append tests)

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces (methods appended to `Workspace`): `addPlaceholderLeaf(tabsId): void`, `moveLeaf(leafId, targetTabsId, index): void`, `splitLeaf(leafId, targetTabsId, edge): void`, `resizeSplitIn(kind, splitId, sizes, persist?): void`, `setSidebarWidth(kind: SidebarKind, width): void`, `toggleSidebar(kind: SidebarKind): void`, `setRibbonItemHidden(id, hidden): void`, `setStatusBar(side: 'left' | 'right', text): void`, `switchWorkspace(name): void`, `addWorkspace(name): void`, `deleteWorkspace(name): void`. Plus module-level `createWorkspace(container: HTMLElement, storage: StorageLike): Workspace` and `views.ts`'s `mountViews(ws: Workspace, container: HTMLElement): void` (stub). Tasks 5–6 consume all of these.

- [ ] **Step 1: Append failing tests**

Append to `test/workspace.test.ts`:

```ts
test('addPlaceholderLeaf appends Untitled N to the given group and activates it', () => {
  const { ws } = makeWs();
  const mainTabs = findFirstTabs(ws.getRegionState('main').root);
  ws.addPlaceholderLeaf(mainTabs.id);
  const after = findFirstTabs(ws.getRegionState('main').root);
  assert.equal(after.children.length, 2);
  assert.equal(after.children[1].view.title, 'Untitled 2');
  assert.equal(after.activeId, after.children[1].id);
});

test('moveLeaf reorders within the same group', () => {
  const { ws } = makeWs();
  const leftTabs = findFirstTabs(ws.getRegionState('left').root);
  const [first, second] = leftTabs.children;
  ws.moveLeaf(first.id, leftTabs.id, 2);
  const after = findFirstTabs(ws.getRegionState('left').root);
  assert.deepEqual(after.children.map((l) => l.id), [second.id, first.id]);
});

test('moveLeaf moves across regions; moving a region-emptying leaf is a no-op', () => {
  const { ws } = makeWs();
  const leftTabs = findFirstTabs(ws.getRegionState('left').root);
  const mainTabs = findFirstTabs(ws.getRegionState('main').root);
  const moved = leftTabs.children[0];
  ws.moveLeaf(moved.id, mainTabs.id, 0);
  assert.equal(findFirstTabs(ws.getRegionState('main').root).children[0].id, moved.id);
  assert.equal(findFirstTabs(ws.getRegionState('left').root).children.length, 1);

  const rightTabs = findFirstTabs(ws.getRegionState('right').root);
  // right region still has 2 leaves; empty it down to 1 then try to move the last one out
  ws.moveLeaf(rightTabs.children[0].id, mainTabs.id, 0);
  const lastRight = findFirstTabs(ws.getRegionState('right').root).children[0];
  ws.moveLeaf(lastRight.id, mainTabs.id, 0);
  assert.equal(findFirstTabs(ws.getRegionState('right').root).children[0].id, lastRight.id);
});

test('splitLeaf extracts a leaf and splits the target group', () => {
  const { ws } = makeWs();
  const leftTabs = findFirstTabs(ws.getRegionState('left').root);
  const mainTabs = findFirstTabs(ws.getRegionState('main').root);
  const moved = leftTabs.children[1];
  ws.splitLeaf(moved.id, mainTabs.id, 'right');
  const mainRoot = ws.getRegionState('main').root;
  assert.equal(mainRoot.type, 'split');
  assert.equal(mainRoot.children[1].children[0].id, moved.id);
  assert.equal(findFirstTabs(ws.getRegionState('left').root).children.length, 1);
});

test('resizeSplitIn: persist=false re-renders without saving; persist=true saves', () => {
  const { ws, storage } = makeWs();
  ws.createLeaf({ type: 'x', title: 'b' }, { split: 'right' });
  const split = ws.getRegionState('main').root;
  const savedBefore = storage.getItem(STORAGE_KEY);
  let layouts = 0;
  ws.on('layout-change', () => { layouts += 1; });
  ws.resizeSplitIn('main', split.id, [0.3, 0.7], false);
  assert.equal(layouts, 1);
  assert.equal(storage.getItem(STORAGE_KEY), savedBefore);
  ws.resizeSplitIn('main', split.id, [0.3, 0.7], true);
  assert.notEqual(storage.getItem(STORAGE_KEY), savedBefore);
  assert.deepEqual(ws.getRegionState('main').root.sizes, [0.3, 0.7]);
});

test('setSidebarWidth clamps; toggleSidebar flips; setRibbonItemHidden persists; setStatusBar is ephemeral', () => {
  const { ws, storage } = makeWs();
  ws.setSidebarWidth('left', 9999);
  assert.equal(ws.getRegionState('left').width, 600);
  ws.toggleSidebar('right');
  assert.equal(ws.getRegionState('right').collapsed, true);
  ws.setRibbonItemHidden('workspaces', true);
  assert.equal(new Workspace(storage).getRibbonHiddenItems().workspaces, true);

  const savedBefore = storage.getItem(STORAGE_KEY);
  ws.setStatusBar('left', 'hello');
  assert.equal(ws.getStatusText().left, 'hello');
  assert.equal(storage.getItem(STORAGE_KEY), savedBefore);
});

test('workspace management: add/switch/delete; switching destroys view instances', () => {
  const { ws } = makeWs();
  let destroyed = 0;
  ws.registerView('x', () => ({ el: {}, destroy: () => { destroyed += 1; } }));
  const id = ws.createLeaf({ type: 'x', title: 'a' });
  ws.getOrCreateViewInstance(id);

  ws.addWorkspace('work');
  assert.equal(ws.getActiveWorkspaceName(), 'work');
  assert.equal(destroyed, 1);
  assert.deepEqual(ws.getWorkspaceNames(), ['default', 'work']);
  assert.equal(ws.getLeaf(id), null); // fresh layout

  ws.switchWorkspace('default');
  assert.ok(ws.getLeaf(id)); // original layout restored

  ws.deleteWorkspace('work');
  assert.deepEqual(ws.getWorkspaceNames(), ['default']);
  assert.throws(() => ws.deleteWorkspace('default'));
});

test('switching workspaces harvests view states before destroying instances', () => {
  const { ws } = makeWs();
  ws.registerView('x', () => ({ el: {}, getState: () => ({ pos: 7 }) }));
  const id = ws.createLeaf({ type: 'x', title: 'a', state: { pos: 0 } });
  ws.getOrCreateViewInstance(id);
  ws.addWorkspace('work');
  ws.switchWorkspace('default');
  assert.deepEqual(ws.getLeaf(id).view.state, { pos: 7 });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test test/workspace.test.ts`
Expected: FAIL — the new methods don't exist yet.

- [ ] **Step 3: Create the views stub**

Create `src/workspace/views.ts`:

```ts
import type { Workspace } from './workspace.ts';

// 真正的实现在下一个任务；这个桩让 createWorkspace 先能编译。
export function mountViews(_ws: Workspace, _container: HTMLElement): void {}
```

- [ ] **Step 4: Append the gesture/management methods and the entry**

Append INSIDE the `Workspace` class body (before its closing brace):

```ts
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
    this.commit();
    this.emitActiveLeaf(leaf.id);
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
      this.commit();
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
    this.commit();
    this.emitActiveLeaf(leafId);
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
    this.commit();
    this.emitActiveLeaf(leafId);
  }

  resizeSplitIn(kind: RegionKind, splitId: string, sizes: number[], persist = true): void {
    const ws = getActiveWorkspace(this.root);
    ws[kind].root = resizeSplit(ws[kind].root, splitId, sizes);
    this.commit(persist);
  }

  setSidebarWidth(kind: SidebarKind, width: number): void {
    getActiveWorkspace(this.root)[kind].width = clamp(width, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH);
    this.commit();
  }

  toggleSidebar(kind: SidebarKind): void {
    const region = getActiveWorkspace(this.root)[kind];
    region.collapsed = !region.collapsed;
    this.commit();
  }

  setRibbonItemHidden(id: string, hidden: boolean): void {
    getActiveWorkspace(this.root).ribbon.hiddenItems[id] = hidden;
    this.commit();
  }

  // 状态栏文本是临时状态：触发重渲染但不持久化。
  setStatusBar(side: 'left' | 'right', text: string): void {
    this.statusText[side] = text;
    this.commit(false);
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
```

Append at the END of `workspace.ts` (module level), and add `import { mountViews } from './views.ts';` at the top of the file:

```ts
// =====================================================================
// 入口 — 创建 Store 并挂载视图层
// =====================================================================

export function createWorkspace(container: HTMLElement, storage: StorageLike): Workspace {
  const workspace = new Workspace(storage);
  mountViews(workspace, container);
  return workspace;
}
```

- [ ] **Step 5: Run to verify pass**

Run: `node --test test/workspace.test.ts` then `npm test` then `npx tsc --noEmit`
Expected: all PASS / no type errors. (`createWorkspace` itself is not unit-testable in Node — `mountViews`'s real body needs `document` — it is verified in the browser in Task 5.)

- [ ] **Step 6: Commit**

```bash
git add src/workspace/workspace.ts src/workspace/views.ts test/workspace.test.ts
git commit -m "v3: add Workspace gestures, multi-workspace management, createWorkspace entry"
```

---

### Task 5: views.ts — full shell rendering (no drag yet) + main.ts switch

**Files:**
- Modify: `src/workspace/views.ts` (replace the stub with the real implementation, minus drag-and-drop)
- Modify: `src/main.ts` (switch to the v3 entry)

**Interfaces:**
- Consumes: `Workspace` methods from Tasks 3–4; `clamp`, `SIDEBAR_MIN_WIDTH`, `SIDEBAR_MAX_WIDTH` (runtime) and types (type-only) from `workspace.ts`.
- Produces: `mountViews(ws, container)` real implementation. Task 6 extends `renderTabs` with drag-and-drop.
- CSS contract: reuses the existing `workspace.css` class names verbatim (`workspace`, `workspace-ribbon(__icon)`, `workspace-region--left/--main/--right/--collapsed`, `workspace-region__body/__resizer(--active)`, `workspace-main-right-toggle`, `pane-split(--horizontal/--vertical/__child/__handle(--active))`, `pane-tabs(__strip/__tab(--active)/__tab-close/__add/__content)`, `workspace-statusbar`, `workspace-switcher*`). `workspace.css` itself is not modified.

- [ ] **Step 1: Implement `views.ts`**

Replace `src/workspace/views.ts` entirely:

```ts
import type {
  Workspace,
  PaneNode,
  SplitNode,
  TabsNode,
  RegionKind,
  SidebarKind,
} from './workspace.ts';
import { clamp, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH } from './workspace.ts';

const MIN_PANE_FRACTION = 0.1;

// =====================================================================
// 挂载 — 构建静态骨架，订阅 layout-change 做全量重渲染
// =====================================================================

export function mountViews(ws: Workspace, container: HTMLElement): void {
  container.innerHTML = '';
  const shell = div('workspace');
  const ribbonEl = div('workspace-ribbon');
  const leftEl = div('workspace-region workspace-region--left');
  const mainEl = div('workspace-region workspace-region--main');
  const rightEl = div('workspace-region workspace-region--right');
  const statusEl = div('workspace-statusbar');
  const switcher = createSwitcher(ws);
  shell.append(ribbonEl, leftEl, mainEl, rightEl, statusEl, switcher.el);
  container.appendChild(shell);

  const render = () => {
    renderRibbon(ws, ribbonEl, switcher);
    renderRegion(ws, leftEl, 'left');
    renderRegion(ws, mainEl, 'main');
    renderRegion(ws, rightEl, 'right');
    renderStatusBar(ws, statusEl);
    switcher.render();
  };
  ws.on('layout-change', render);
  render();
}

function div(className: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = className;
  return el;
}

// =====================================================================
// Ribbon — 内置图标 + 右键隐藏
// =====================================================================

interface SwitcherHandle {
  el: HTMLElement;
  toggle(): void;
  render(): void;
}

function renderRibbon(ws: Workspace, root: HTMLElement, switcher: SwitcherHandle): void {
  root.innerHTML = '';
  const hidden = ws.getRibbonHiddenItems();
  const items = [
    { id: 'toggle-left-sidebar', label: '«', title: '折叠/展开左侧栏', onClick: () => ws.toggleSidebar('left') },
    { id: 'workspaces', label: 'W', title: '工作区', onClick: () => switcher.toggle() },
  ];
  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'workspace-ribbon__icon';
    btn.title = item.title;
    btn.textContent = item.label;
    btn.hidden = Boolean(hidden[item.id]);
    btn.addEventListener('click', item.onClick);
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      ws.setRibbonItemHidden(item.id, true);
    });
    if (item.id === 'workspaces') btn.setAttribute('data-workspace-switcher-toggle', '');
    root.appendChild(btn);
  }
}

// =====================================================================
// Region — 折叠 / 侧栏拖宽 / 主区右缘折叠钮
// =====================================================================

function renderRegion(ws: Workspace, root: HTMLElement, kind: RegionKind): void {
  const state = ws.getRegionState(kind);
  root.innerHTML = '';
  if (kind !== 'main') {
    root.classList.toggle('workspace-region--collapsed', state.collapsed);
    root.style.setProperty('--region-width', `${state.width}px`);
  }
  const body = div('workspace-region__body');
  const pane = renderPane(ws, kind, state.root);
  pane.classList.add('pane-split__child');
  pane.style.flexBasis = '100%';
  const tree = div('pane-tree');
  tree.appendChild(pane);
  body.appendChild(tree);
  root.appendChild(body);

  if (kind === 'main') {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'workspace-main-right-toggle';
    toggle.title = '折叠/展开右侧栏';
    toggle.textContent = '»';
    toggle.addEventListener('click', () => ws.toggleSidebar('right'));
    root.appendChild(toggle);
  } else {
    const resizer = div('workspace-region__resizer');
    resizer.addEventListener('pointerdown', (e) =>
      startSidebarResize(ws, kind as SidebarKind, root, resizer, e),
    );
    root.appendChild(resizer);
  }
}

function startSidebarResize(
  ws: Workspace,
  kind: SidebarKind,
  regionEl: HTMLElement,
  resizer: HTMLElement,
  event: PointerEvent,
): void {
  event.preventDefault();
  resizer.setPointerCapture(event.pointerId);
  resizer.classList.add('workspace-region__resizer--active');
  const startX = event.clientX;
  const startWidth = ws.getRegionState(kind).width;
  let finalWidth = startWidth;

  const onMove = (e: PointerEvent) => {
    const delta = kind === 'left' ? e.clientX - startX : startX - e.clientX;
    finalWidth = clamp(startWidth + delta, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH);
    // 拖拽过程只更新 CSS 变量做预览，pointerup 时才提交一次
    regionEl.style.setProperty('--region-width', `${finalWidth}px`);
  };
  const onUp = () => {
    resizer.classList.remove('workspace-region__resizer--active');
    resizer.releasePointerCapture(event.pointerId);
    resizer.removeEventListener('pointermove', onMove);
    resizer.removeEventListener('pointerup', onUp);
    ws.setSidebarWidth(kind, finalWidth);
  };
  resizer.addEventListener('pointermove', onMove);
  resizer.addEventListener('pointerup', onUp);
}

// =====================================================================
// Pane — 递归渲染 split / tabs
// =====================================================================

function renderPane(ws: Workspace, kind: RegionKind, node: PaneNode): HTMLElement {
  return node.type === 'split' ? renderSplit(ws, kind, node) : renderTabs(ws, kind, node);
}

function renderSplit(ws: Workspace, kind: RegionKind, node: SplitNode): HTMLElement {
  const el = div(`pane-split pane-split--${node.direction}`);
  node.children.forEach((child, index) => {
    const childEl = renderPane(ws, kind, child);
    childEl.classList.add('pane-split__child');
    childEl.style.flexBasis = `${node.sizes[index] * 100}%`;
    el.appendChild(childEl);
    if (index < node.children.length - 1) {
      const handle = div(`pane-split__handle pane-split__handle--${node.direction}`);
      handle.addEventListener('pointerdown', (e) => startSplitResize(ws, kind, node, index, handle, e));
      el.appendChild(handle);
    }
  });
  return el;
}

// 拖动过程每帧走 store 的瞬时提交（persist=false）触发全量重渲染，把手元素
// 随之销毁；监听器因此挂在 document 上——document 不会被重建，事件不丢。
function startSplitResize(
  ws: Workspace,
  kind: RegionKind,
  split: SplitNode,
  index: number,
  handle: HTMLElement,
  event: PointerEvent,
): void {
  event.preventDefault();
  const containerEl = handle.parentElement;
  if (!containerEl) return;
  const rect = containerEl.getBoundingClientRect();
  const containerSize = split.direction === 'horizontal' ? rect.width : rect.height;
  const startPos = split.direction === 'horizontal' ? event.clientX : event.clientY;
  const startSizes = [...split.sizes];
  const a = index;
  const b = index + 1;
  let lastSizes = startSizes;
  handle.classList.add('pane-split__handle--active');

  const onMove = (e: PointerEvent) => {
    const pos = split.direction === 'horizontal' ? e.clientX : e.clientY;
    const deltaFraction = (pos - startPos) / containerSize;
    const pairTotal = startSizes[a] + startSizes[b];
    const newA = clamp(startSizes[a] + deltaFraction, MIN_PANE_FRACTION, pairTotal - MIN_PANE_FRACTION);
    const sizes = [...startSizes];
    sizes[a] = newA;
    sizes[b] = pairTotal - newA;
    lastSizes = sizes;
    ws.resizeSplitIn(kind, split.id, sizes, false);
  };
  const onUp = () => {
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    ws.resizeSplitIn(kind, split.id, lastSizes, true);
  };
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
}

function renderTabs(ws: Workspace, kind: RegionKind, node: TabsNode): HTMLElement {
  const container = div('pane-tabs');
  const strip = div('pane-tabs__strip');

  for (const leaf of node.children) {
    const tabEl = div('pane-tabs__tab');
    tabEl.classList.toggle('pane-tabs__tab--active', leaf.id === node.activeId);
    tabEl.addEventListener('click', () => ws.setActiveLeaf(leaf.id));

    const titleEl = document.createElement('span');
    titleEl.textContent = leaf.view.title;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'pane-tabs__tab-close';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      ws.closeLeaf(leaf.id);
    });

    tabEl.append(titleEl, closeBtn);
    strip.appendChild(tabEl);
  }

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'pane-tabs__add';
  addBtn.textContent = '+';
  addBtn.title = '新建占位标签页';
  addBtn.addEventListener('click', () => ws.addPlaceholderLeaf(node.id));
  strip.appendChild(addBtn);

  const content = div('pane-tabs__content');
  const activeLeaf = node.children.find((leaf) => leaf.id === node.activeId);
  if (activeLeaf) {
    const instance = ws.getOrCreateViewInstance(activeLeaf.id);
    if (instance) {
      // 视图实例的 el 是缓存复用的：布局 DOM 每次全量重建，但这里只是把
      // 同一个元素重新挂进来，编辑器内部状态不丢。
      content.appendChild(instance.el);
    } else {
      content.textContent = `占位内容区 - "${activeLeaf.view.title}" 尚未接入编辑器`;
    }
  } else {
    content.textContent = '没有打开的标签页';
  }

  container.append(strip, content);
  return container;
}

// =====================================================================
// 状态栏
// =====================================================================

function renderStatusBar(ws: Workspace, root: HTMLElement): void {
  const text = ws.getStatusText();
  root.innerHTML = '';
  const left = div('workspace-statusbar__left');
  left.textContent = text.left;
  const right = div('workspace-statusbar__right');
  right.textContent = text.right;
  root.append(left, right);
}

// =====================================================================
// 工作区切换器弹层
// =====================================================================

function createSwitcher(ws: Workspace): SwitcherHandle {
  let isOpen = false;
  const root = div('workspace-switcher');
  root.style.display = 'none';

  const list = div('workspace-switcher__list');
  const form = div('workspace-switcher__form');
  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = '新工作区名称';
  input.className = 'workspace-switcher__input';
  const createBtn = document.createElement('button');
  createBtn.type = 'button';
  createBtn.textContent = '新建';
  createBtn.className = 'workspace-switcher__create';
  const error = div('workspace-switcher__error');
  form.append(input, createBtn);
  root.append(list, form, error);

  function open(): void {
    isOpen = true;
    root.style.display = 'block';
    error.textContent = '';
    renderList();
  }
  function close(): void {
    isOpen = false;
    root.style.display = 'none';
  }

  createBtn.addEventListener('click', () => {
    const name = input.value.trim();
    if (!name) {
      error.textContent = '名称不能为空';
      return;
    }
    if (ws.getWorkspaceNames().includes(name)) {
      error.textContent = '该名称已存在';
      return;
    }
    ws.addWorkspace(name);
    input.value = '';
    close();
  });

  document.addEventListener('click', (e) => {
    if (!isOpen) return;
    const target = e.target as HTMLElement;
    if (!root.contains(target) && !target.closest('[data-workspace-switcher-toggle]')) {
      close();
    }
  });

  function renderList(): void {
    list.innerHTML = '';
    const names = ws.getWorkspaceNames();
    const active = ws.getActiveWorkspaceName();
    for (const name of names) {
      const row = div('workspace-switcher__row');
      row.classList.toggle('workspace-switcher__row--active', name === active);
      const label = document.createElement('span');
      label.className = 'workspace-switcher__row-label';
      label.textContent = name;
      label.addEventListener('click', () => {
        ws.switchWorkspace(name);
        close();
      });
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'workspace-switcher__row-delete';
      del.textContent = '×';
      del.disabled = names.length <= 1;
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        ws.deleteWorkspace(name);
      });
      row.append(label, del);
      list.appendChild(row);
    }
  }

  return {
    el: root,
    toggle() {
      if (isOpen) close();
      else open();
    },
    render() {
      if (isOpen) renderList();
    },
  };
}
```

- [ ] **Step 2: Switch `main.ts`**

Replace `src/main.ts` entirely:

```ts
import './workspace/workspace.css'
import { createWorkspace } from './workspace/workspace.ts'

const app = document.querySelector<HTMLDivElement>('#app')!
const ws = createWorkspace(app, window.localStorage)
ws.setStatusBar('left', 'cnote workspace')
ws.setStatusBar('right', '就绪')
```

- [ ] **Step 3: Type-check and test**

Run: `npx tsc --noEmit && npm test`
Expected: no type errors; all tests pass (old v2 files still compile — they're unused but present until Task 7).

- [ ] **Step 4: Manually verify in the browser**

Run: `npm run dev`, clear localStorage first (old v2 payload fails v3 validation and resets anyway).
Expected:
- Shell renders as before: ribbon («, W), left Files/Search, main Untitled, right Outline/Backlinks, status bar pill bottom-right reading "cnote workspace / 就绪".
- Tab click switches; × closes (last tab of a region no-ops); + adds "Untitled N".
- « collapses/expands left; » on main's right edge collapses/expands right; sidebar drag-resize clamps 200–600.
- W opens the switcher: create "work" (fresh layout), switch back to "default" (layout restored), delete "work", outside click closes, delete disabled on last workspace.
- Right-click « or W hides it; reload keeps it hidden.
- Reload restores everything. No console errors.

- [ ] **Step 5: Commit**

```bash
git add src/workspace/views.ts src/main.ts
git commit -m "v3: implement views.ts shell rendering and switch main.ts to the new entry"
```

---

### Task 6: views.ts — drag & drop (split / reorder / cross-group)

**Files:**
- Modify: `src/workspace/views.ts`

**Interfaces:**
- Consumes: `ws.moveLeaf`, `ws.splitLeaf` (Task 4); `Edge` type from `workspace.ts`.
- No new exports.

- [ ] **Step 1: Add drag support to `renderTabs`**

In `views.ts`, add to the top-of-file constants and type imports (`Edge` joins the type import list):

```ts
const DRAG_MIME = 'application/x-cnote-leaf';

interface DragPayload {
  leafId: string;
}
```

In `renderTabs`, make each tab draggable — inside the `for (const leaf of node.children)` loop, right after `tabEl.addEventListener('click', ...)`:

```ts
    tabEl.draggable = true;
    tabEl.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData(DRAG_MIME, JSON.stringify({ leafId: leaf.id }));
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });
```

Still in `renderTabs`, right after the tab loop and before the `addBtn` block, add the strip drop-target (insertion line + reorder/cross-group move):

```ts
  const insertionLine = div('pane-tabs__insertion-line');
  strip.appendChild(insertionLine);
  let currentInsertIndex: number | null = null;

  strip.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes(DRAG_MIME)) return;
    e.preventDefault();
    const tabEls = Array.from(strip.querySelectorAll<HTMLElement>('.pane-tabs__tab'));
    let index = tabEls.length;
    for (let i = 0; i < tabEls.length; i++) {
      const rect = tabEls[i].getBoundingClientRect();
      if (e.clientX < rect.left + rect.width / 2) {
        index = i;
        break;
      }
    }
    currentInsertIndex = index;
    insertionLine.style.display = 'block';
    const stripRect = strip.getBoundingClientRect();
    let x: number;
    if (tabEls.length === 0) x = 0;
    else if (index >= tabEls.length) x = tabEls[tabEls.length - 1].getBoundingClientRect().right - stripRect.left;
    else x = tabEls[index].getBoundingClientRect().left - stripRect.left;
    insertionLine.style.left = `${x}px`;
  });

  strip.addEventListener('dragleave', () => {
    insertionLine.style.display = 'none';
  });

  strip.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.types.includes(DRAG_MIME)) return;
    e.preventDefault();
    insertionLine.style.display = 'none';
    const raw = e.dataTransfer.getData(DRAG_MIME);
    if (raw && currentInsertIndex !== null) {
      const payload = JSON.parse(raw) as DragPayload;
      ws.moveLeaf(payload.leafId, node.id, currentInsertIndex);
    }
    currentInsertIndex = null;
  });
```

Still in `renderTabs`, after the `content` element's children are set (at the end, before `container.append(strip, content)`), add the content drop-target (edge overlay + split/center-move):

```ts
  const overlay = div('pane-tabs__drop-overlay');
  content.appendChild(overlay);
  let currentEdge: Edge | null = null;

  content.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes(DRAG_MIME)) return;
    e.preventDefault();
    const rect = content.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;
    const relY = (e.clientY - rect.top) / rect.height;
    currentEdge =
      relY < 0.25 ? 'top' : relY > 0.75 ? 'bottom' : relX < 0.25 ? 'left' : relX > 0.75 ? 'right' : null;
    overlay.style.display = 'block';
    switch (currentEdge) {
      case 'top':
        overlay.style.inset = '0 0 75% 0';
        break;
      case 'bottom':
        overlay.style.inset = '75% 0 0 0';
        break;
      case 'left':
        overlay.style.inset = '0 75% 0 0';
        break;
      case 'right':
        overlay.style.inset = '0 0 0 75%';
        break;
      default:
        overlay.style.inset = '0';
    }
  });

  content.addEventListener('dragleave', () => {
    overlay.style.display = 'none';
  });

  content.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.types.includes(DRAG_MIME)) return;
    e.preventDefault();
    overlay.style.display = 'none';
    const raw = e.dataTransfer.getData(DRAG_MIME);
    if (raw) {
      const payload = JSON.parse(raw) as DragPayload;
      if (currentEdge === null) {
        // 中央落点 = 并入该组末尾（同组内等价于移到最后）
        ws.moveLeaf(payload.leafId, node.id, node.children.length);
      } else {
        ws.splitLeaf(payload.leafId, node.id, currentEdge);
      }
    }
    currentEdge = null;
  });
```

- [ ] **Step 2: Type-check**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Manually verify in the browser**

Run: `npm run dev`.
Expected:
- Dragging a tab over another pane's content shows the purple overlay (center = full pane, edges = 25% band); dropping on an edge splits with the moved tab in the new pane; dropping center moves it into that group; source region loses the tab (pruned if it was the group's last).
- Dragging within a strip shows the insertion line and reorders on drop; dragging onto a different strip moves the tab to that index — including across regions (left ↔ main ↔ right).
- Dragging a region's only leaf out is a no-op (tab stays).
- Reload preserves the new layout. No console errors.

- [ ] **Step 4: Commit**

```bash
git add src/workspace/views.ts
git commit -m "v3: add drag-and-drop (split on edge, reorder, cross-group move)"
```

---

### Task 7: Delete v2 files + full verification

**Files:**
- Delete: `src/workspace/paneModel.ts`, `src/workspace/state.ts`, `src/workspace/PaneTree.ts`, `src/workspace/Region.ts`, `src/workspace/Ribbon.ts`, `src/workspace/StatusBar.ts`, `src/workspace/Workspace.ts`, `src/workspace/WorkspaceSwitcher.ts`
- Delete: `test/paneModel.test.ts`, `test/state.test.ts`

**Interfaces:** none — dead code removal; nothing in v3 imports any of these.

- [ ] **Step 1: Confirm nothing references the old modules**

Run: `grep -rn "from './paneModel\|from './state\|from './PaneTree\|from './Region.ts\|from './Ribbon\|from './StatusBar\|from './Workspace.ts\|from './WorkspaceSwitcher" src/`
Expected: no matches.

- [ ] **Step 2: Delete**

```bash
git rm src/workspace/paneModel.ts src/workspace/state.ts src/workspace/PaneTree.ts \
       src/workspace/Region.ts src/workspace/Ribbon.ts src/workspace/StatusBar.ts \
       src/workspace/Workspace.ts src/workspace/WorkspaceSwitcher.ts \
       test/paneModel.test.ts test/state.test.ts
```

- [ ] **Step 3: Full automated verification**

Run: `npm test && npx tsc --noEmit && npm run build && rm -rf dist`
Expected: all v3 tests pass (the only remaining test file is `test/workspace.test.ts`); no type errors; build succeeds.

- [ ] **Step 4: Full manual E2E walkthrough**

Run: `npm run dev` and walk through every capability in one pass: tab add/switch/close; collapse/expand both sidebars (« in ribbon, » on main's right edge); sidebar drag-resize; drag-to-split on all four edges; tab reorder and cross-region move; ribbon right-click hide + reload persistence; workspace create/switch/delete with independent layouts; final reload restores everything. Additionally verify the public API from the devtools console:

```js
const mod = await import('/src/workspace/workspace.ts');
// (main.ts's instance isn't exposed; just verify module exports exist)
typeof mod.createWorkspace === 'function' && typeof mod.Workspace === 'function'
```

Expected: everything works, no console errors.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "v3: remove superseded v2 workspace implementation"
```
