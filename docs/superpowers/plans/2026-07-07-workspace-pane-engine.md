# Workspace Pane Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the flat workspace-shell state model with a recursive `split`/`tabs`/`leaf` pane engine (matching Obsidian's real `workspace.json` shape) across `main`/`left`/`right`, with drag-to-split, tab reordering/cross-group move, ribbon hidden-item persistence, and multi-workspace switching.

**Architecture:** Pure tree operations (`paneModel.ts`) are fully decoupled from DOM rendering (`PaneTree.ts`). `Region.ts` wraps one `PaneTree` per named region, adding collapse/resize for `left`/`right`. `Workspace.ts` owns the top-level `RootState` (all named workspaces), wires `Ribbon`, three `Region`s, `StatusBar`, and `WorkspaceSwitcher`, and persists on every change. Only `left`/`main`/`right` regions are torn down and rebuilt on a workspace switch; `Ribbon` and `StatusBar` are global and persist across switches.

**Tech Stack:** Vite + TypeScript, no UI framework, native DOM APIs, no new npm dependencies. `node --test` covers all of `paneModel.ts` and `state.ts` (pure logic). DOM/drag work is verified manually via `npm run dev`, plus a temporary Playwright + headless Chromium install kept in the scratch directory (outside the repo, not a project dependency) for screenshot verification.

Reference spec: `docs/superpowers/specs/2026-07-07-workspace-pane-engine-design.md`

## Global Constraints

- No new npm dependencies in `cnote` itself.
- All TypeScript must satisfy `tsconfig.json`: `noUnusedLocals`, `noUnusedParameters`, `erasableSyntaxOnly` (no enums, no constructor parameter-property shorthand, no namespaces with runtime values), `noFallthroughCasesInSwitch`.
- Imports use explicit `.ts` extensions.
- Single `localStorage` key `cnote:workspace`, now holding a `RootState` (all named workspaces + `active`).
- Sidebar width clamp: `[SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH]` = `[200, 600]`.
- Split pane minimum size fraction: `MIN_PANE_FRACTION = 0.1`.
- No same-direction split flattening, no context-menu popups, no workspace rename/explicit-save, no DOM diffing — full re-render on every state change (see spec's "Explicit simplifications").
- This supersedes `docs/superpowers/plans/2026-07-07-workspace-shell.md` (see its superseded note). The already-committed `src/workspace/state.ts`/`state.test.ts` from that plan are fully replaced by this plan's Task 1–3. `Ribbon.ts` (Task 3 of the old plan, not yet committed) and `StatusBar.ts` are not yet built — this plan builds them fresh at the point they're needed (Task 8 reuses the same design, since it was never committed).

---

### Task 1: Pane model — types and constructors

**Files:**
- Create: `src/workspace/paneModel.ts`
- Create: `src/workspace/paneModel.test.ts`

**Interfaces:**
- Produces: `Direction`, `Edge`, `LeafState`, `LeafNode`, `TabsNode`, `SplitNode`, `PaneNode`, `createLeaf(title: string): LeafNode`, `createTabs(leaves: LeafNode[]): TabsNode`, `createSplit(direction: Direction, children: PaneNode[]): SplitNode`, `findTabsNode(root: PaneNode, tabsId: string): TabsNode | null`, `findLeafOwner(root: PaneNode, leafId: string): TabsNode | null`, `collectLeaves(root: PaneNode): LeafNode[]`. Task 2 adds the mutation functions to this same file.

- [ ] **Step 1: Write the failing tests**

Create `src/workspace/paneModel.test.ts`:

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createLeaf,
  createTabs,
  createSplit,
  findTabsNode,
  findLeafOwner,
  collectLeaves,
} from './paneModel.ts';

test('createLeaf produces a unique-id leaf with the given title', () => {
  const a = createLeaf('Files');
  const b = createLeaf('Files');
  assert.equal(a.type, 'leaf');
  assert.equal(a.state.type, 'placeholder');
  assert.equal(a.state.state.title, 'Files');
  assert.notEqual(a.id, b.id);
});

test('createTabs wraps leaves and activates the first one', () => {
  const leaf = createLeaf('Files');
  const tabs = createTabs([leaf]);
  assert.equal(tabs.type, 'tabs');
  assert.deepEqual(tabs.children, [leaf]);
  assert.equal(tabs.activeId, leaf.id);
});

test('createSplit assigns equal fractional sizes by default', () => {
  const tabsA = createTabs([createLeaf('A')]);
  const tabsB = createTabs([createLeaf('B')]);
  const split = createSplit('horizontal', [tabsA, tabsB]);
  assert.equal(split.type, 'split');
  assert.equal(split.direction, 'horizontal');
  assert.deepEqual(split.sizes, [0.5, 0.5]);
});

test('findTabsNode locates a nested tabs node by id', () => {
  const tabsA = createTabs([createLeaf('A')]);
  const tabsB = createTabs([createLeaf('B')]);
  const root = createSplit('horizontal', [tabsA, tabsB]);
  assert.equal(findTabsNode(root, tabsB.id), tabsB);
  assert.equal(findTabsNode(root, 'missing'), null);
});

test('findLeafOwner locates the tabs node containing a leaf', () => {
  const leafA = createLeaf('A');
  const leafB = createLeaf('B');
  const tabsA = createTabs([leafA]);
  const tabsB = createTabs([leafB]);
  const root = createSplit('vertical', [tabsA, tabsB]);
  assert.equal(findLeafOwner(root, leafB.id), tabsB);
  assert.equal(findLeafOwner(root, 'missing'), null);
});

test('collectLeaves flattens every leaf across nested splits', () => {
  const leafA = createLeaf('A');
  const leafB = createLeaf('B');
  const leafC = createLeaf('C');
  const inner = createSplit('vertical', [createTabs([leafB]), createTabs([leafC])]);
  const root = createSplit('horizontal', [createTabs([leafA]), inner]);
  const leaves = collectLeaves(root);
  assert.deepEqual(
    leaves.map((l) => l.id).sort(),
    [leafA.id, leafB.id, leafC.id].sort(),
  );
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test src/workspace/paneModel.test.ts`
Expected: FAIL — `Cannot find module './paneModel.ts'`.

- [ ] **Step 3: Implement `paneModel.ts`**

Create `src/workspace/paneModel.ts`:

```ts
export type Direction = 'horizontal' | 'vertical';
export type Edge = 'top' | 'bottom' | 'left' | 'right';

export interface LeafState {
  type: string;
  state: { title: string };
}

export interface LeafNode {
  id: string;
  type: 'leaf';
  state: LeafState;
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

export function createLeaf(title: string): LeafNode {
  return {
    id: crypto.randomUUID(),
    type: 'leaf',
    state: { type: 'placeholder', state: { title } },
  };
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

export function collectLeaves(root: PaneNode): LeafNode[] {
  if (root.type === 'tabs') return [...root.children];
  return root.children.flatMap((child) => collectLeaves(child));
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test src/workspace/paneModel.test.ts`
Expected: PASS — 6 pass, 0 fail.

- [ ] **Step 5: Commit**

```bash
git add src/workspace/paneModel.ts src/workspace/paneModel.test.ts
git commit -m "Add pane model types and tree constructors/lookups"
```

---

### Task 2: Pane model — tree mutations

**Files:**
- Modify: `src/workspace/paneModel.ts`
- Modify: `src/workspace/paneModel.test.ts`

**Interfaces:**
- Produces (appended to Task 1's exports): `removeLeaf(root: PaneNode, leafId: string): PaneNode | null`, `insertLeafIntoTabs(root: PaneNode, tabsId: string, leaf: LeafNode, index: number): PaneNode`, `splitTabs(root: PaneNode, targetTabsId: string, edge: Edge, leaf: LeafNode): PaneNode`, `reorderTab(root: PaneNode, tabsId: string, leafId: string, toIndex: number): PaneNode`, `resizeSplit(root: PaneNode, splitId: string, sizes: number[]): PaneNode`. `PaneTree.ts` (Tasks 4–5, 12, 14) is the consumer of all of these.

- [ ] **Step 1: Write the failing tests**

Append to `src/workspace/paneModel.test.ts` (add these `test(...)` blocks after the existing ones, keep the existing `import` line but add the new names to it):

```ts
import {
  createLeaf,
  createTabs,
  createSplit,
  findTabsNode,
  findLeafOwner,
  collectLeaves,
  removeLeaf,
  insertLeafIntoTabs,
  splitTabs,
  reorderTab,
  resizeSplit,
} from './paneModel.ts';
```

```ts
test('removeLeaf drops the leaf from its tabs node', () => {
  const leafA = createLeaf('A');
  const leafB = createLeaf('B');
  const tabs = createTabs([leafA, leafB]);
  const result = removeLeaf(tabs, leafA.id) as ReturnType<typeof createTabs>;
  assert.equal(result.children.length, 1);
  assert.equal(result.children[0].id, leafB.id);
  assert.equal(result.activeId, leafB.id);
});

test('removeLeaf prunes an emptied tabs node and collapses a single-child split', () => {
  const leafA = createLeaf('A');
  const leafB = createLeaf('B');
  const root = createSplit('horizontal', [createTabs([leafA]), createTabs([leafB])]);
  const result = removeLeaf(root, leafA.id);
  assert.equal(result?.type, 'tabs');
  assert.equal((result as ReturnType<typeof createTabs>).children[0].id, leafB.id);
});

test('removeLeaf returns null when the whole tree becomes empty', () => {
  const leaf = createLeaf('A');
  const tabs = createTabs([leaf]);
  assert.equal(removeLeaf(tabs, leaf.id), null);
});

test('removeLeaf renormalizes sibling sizes after pruning', () => {
  const leafA = createLeaf('A');
  const leafB = createLeaf('B');
  const leafC = createLeaf('C');
  const root = createSplit('horizontal', [
    createTabs([leafA]),
    createTabs([leafB]),
    createTabs([leafC]),
  ]);
  const result = removeLeaf(root, leafA.id) as ReturnType<typeof createSplit>;
  assert.equal(result.children.length, 2);
  assert.ok(Math.abs(result.sizes[0] + result.sizes[1] - 1) < 1e-9);
  assert.ok(Math.abs(result.sizes[0] - 0.5) < 1e-9);
});

test('insertLeafIntoTabs inserts at the given index and activates it', () => {
  const leafA = createLeaf('A');
  const leafC = createLeaf('C');
  const tabs = createTabs([leafA, leafC]);
  const leafB = createLeaf('B');
  const result = insertLeafIntoTabs(tabs, tabs.id, leafB, 1) as ReturnType<typeof createTabs>;
  assert.deepEqual(
    result.children.map((l) => l.id),
    [leafA.id, leafB.id, leafC.id],
  );
  assert.equal(result.activeId, leafB.id);
});

test('splitTabs wraps the target in a new split with the moved leaf ordered by edge', () => {
  const existingLeaf = createLeaf('Existing');
  const tabs = createTabs([existingLeaf]);
  const movedLeaf = createLeaf('Moved');
  const rightResult = splitTabs(tabs, tabs.id, 'right', movedLeaf) as ReturnType<typeof createSplit>;
  assert.equal(rightResult.type, 'split');
  assert.equal(rightResult.direction, 'horizontal');
  assert.equal(rightResult.children[0].id, tabs.id);
  assert.equal((rightResult.children[1] as ReturnType<typeof createTabs>).children[0].id, movedLeaf.id);

  const topResult = splitTabs(tabs, tabs.id, 'top', movedLeaf) as ReturnType<typeof createSplit>;
  assert.equal(topResult.direction, 'vertical');
  assert.equal((topResult.children[0] as ReturnType<typeof createTabs>).children[0].id, movedLeaf.id);
  assert.equal(topResult.children[1].id, tabs.id);
});

test('reorderTab moves a leaf to a new index within the same tabs node', () => {
  const leafA = createLeaf('A');
  const leafB = createLeaf('B');
  const leafC = createLeaf('C');
  const tabs = createTabs([leafA, leafB, leafC]);
  const result = reorderTab(tabs, tabs.id, leafA.id, 3) as ReturnType<typeof createTabs>;
  assert.deepEqual(
    result.children.map((l) => l.id),
    [leafB.id, leafC.id, leafA.id],
  );
});

test('resizeSplit replaces the sizes array of the matching split', () => {
  const root = createSplit('horizontal', [createTabs([createLeaf('A')]), createTabs([createLeaf('B')])]);
  const result = resizeSplit(root, root.id, [0.3, 0.7]) as ReturnType<typeof createSplit>;
  assert.deepEqual(result.sizes, [0.3, 0.7]);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test src/workspace/paneModel.test.ts`
Expected: FAIL — the new imports (`removeLeaf`, etc.) don't exist yet.

- [ ] **Step 3: Implement the mutation functions**

Append to `src/workspace/paneModel.ts`:

```ts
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
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test src/workspace/paneModel.test.ts`
Expected: PASS — 14 pass, 0 fail.

- [ ] **Step 5: Commit**

```bash
git add src/workspace/paneModel.ts src/workspace/paneModel.test.ts
git commit -m "Add pane tree mutation operations (remove/insert/split/reorder/resize)"
```

---

### Task 3: State module — RootState, validation, load/save, workspace CRUD

**Files:**
- Modify (full rewrite): `src/workspace/state.ts`
- Modify (full rewrite): `src/workspace/state.test.ts`

**Interfaces:**
- Consumes: `PaneNode`, `LeafNode`, `TabsNode`, `createLeaf`, `createTabs` from `src/workspace/paneModel.ts` (Tasks 1–2).
- Produces: `RegionState`, `RibbonState`, `StoredWorkspace`, `RootState`, `StorageLike`, `STORAGE_KEY`, `SIDEBAR_MIN_WIDTH`, `SIDEBAR_MAX_WIDTH`, `DEFAULT_WORKSPACE_NAME`, `DEFAULT_ROOT_STATE`, `clamp`, `loadState(storage): RootState`, `saveState(storage, state): void`, `getActiveWorkspace(root): StoredWorkspace`, `switchWorkspace(root, name): RootState`, `createWorkspace(root, name): RootState`, `deleteWorkspace(root, name): RootState`. `Region.ts`, `Workspace.ts`, `WorkspaceSwitcher.ts` (Tasks 6, 9, 18–19) all consume these.

- [ ] **Step 1: Write the failing tests**

Replace `src/workspace/state.test.ts` entirely:

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clamp,
  loadState,
  saveState,
  getActiveWorkspace,
  switchWorkspace,
  createWorkspace,
  deleteWorkspace,
  DEFAULT_ROOT_STATE,
  DEFAULT_WORKSPACE_NAME,
  STORAGE_KEY,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_MAX_WIDTH,
} from './state.ts';

class MemoryStorage {
  private store = new Map<string, string>();

  getItem(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
}

test('clamp restricts value to the given range', () => {
  assert.equal(clamp(250, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH), 250);
  assert.equal(clamp(50, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH), SIDEBAR_MIN_WIDTH);
  assert.equal(clamp(9999, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH), SIDEBAR_MAX_WIDTH);
});

test('loadState returns defaults when storage is empty', () => {
  const state = loadState(new MemoryStorage());
  assert.deepEqual(state, DEFAULT_ROOT_STATE);
});

test('loadState returns defaults when storage has invalid JSON', () => {
  const storage = new MemoryStorage();
  storage.setItem(STORAGE_KEY, '{not valid json');
  assert.deepEqual(loadState(storage), DEFAULT_ROOT_STATE);
});

test('loadState returns defaults when the stored shape is invalid', () => {
  const storage = new MemoryStorage();
  storage.setItem(STORAGE_KEY, JSON.stringify({ workspaces: {}, active: 'nope' }));
  assert.deepEqual(loadState(storage), DEFAULT_ROOT_STATE);
});

test('saveState then loadState round-trips a valid state', () => {
  const storage = new MemoryStorage();
  const modified = switchWorkspace(
    createWorkspace(DEFAULT_ROOT_STATE, 'work'),
    DEFAULT_WORKSPACE_NAME,
  );
  saveState(storage, modified);
  assert.deepEqual(loadState(storage), modified);
});

test('getActiveWorkspace returns the workspace named by active', () => {
  const ws = getActiveWorkspace(DEFAULT_ROOT_STATE);
  assert.equal(ws, DEFAULT_ROOT_STATE.workspaces[DEFAULT_WORKSPACE_NAME]);
});

test('switchWorkspace changes active and throws for an unknown name', () => {
  const withWork = createWorkspace(DEFAULT_ROOT_STATE, 'work');
  const switched = switchWorkspace(withWork, DEFAULT_WORKSPACE_NAME);
  assert.equal(switched.active, DEFAULT_WORKSPACE_NAME);
  assert.throws(() => switchWorkspace(DEFAULT_ROOT_STATE, 'missing'));
});

test('createWorkspace adds a fresh workspace and activates it, rejects duplicates/empty', () => {
  const result = createWorkspace(DEFAULT_ROOT_STATE, 'work');
  assert.ok('work' in result.workspaces);
  assert.equal(result.active, 'work');
  assert.throws(() => createWorkspace(result, 'work'));
  assert.throws(() => createWorkspace(result, ''));
});

test('deleteWorkspace removes a workspace and reassigns active if needed', () => {
  const withWork = createWorkspace(DEFAULT_ROOT_STATE, 'work');
  const deleted = deleteWorkspace(withWork, 'work');
  assert.ok(!('work' in deleted.workspaces));
  assert.equal(deleted.active, DEFAULT_WORKSPACE_NAME);
});

test('deleteWorkspace throws when only one workspace remains', () => {
  assert.throws(() => deleteWorkspace(DEFAULT_ROOT_STATE, DEFAULT_WORKSPACE_NAME));
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test src/workspace/state.test.ts`
Expected: FAIL — `state.ts` doesn't export any of these yet (or still has the old flat-schema exports from the superseded plan).

- [ ] **Step 3: Implement `state.ts`**

Replace `src/workspace/state.ts` entirely:

```ts
import type { PaneNode, LeafNode, TabsNode } from './paneModel.ts';
import { createLeaf, createTabs } from './paneModel.ts';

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

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function buildDefaultRegion(titles: string[], width: number): RegionState {
  return {
    root: createTabs(titles.map((title) => createLeaf(title))),
    width,
    collapsed: false,
  };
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

export const DEFAULT_ROOT_STATE: RootState = {
  workspaces: { [DEFAULT_WORKSPACE_NAME]: buildDefaultWorkspace() },
  active: DEFAULT_WORKSPACE_NAME,
};

function isLeafNode(value: unknown): value is LeafNode {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    v.type === 'leaf' &&
    typeof v.state === 'object' &&
    v.state !== null &&
    typeof (v.state as Record<string, unknown>).type === 'string'
  );
}

function isTabsNode(value: unknown): value is TabsNode {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    v.type === 'tabs' &&
    typeof v.id === 'string' &&
    Array.isArray(v.children) &&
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

function isRibbonState(value: unknown): value is RibbonState {
  if (typeof value !== 'object' || value === null) return false;
  return typeof (value as Record<string, unknown>).hiddenItems === 'object';
}

function isStoredWorkspace(value: unknown): value is StoredWorkspace {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    isRegionState(v.main) &&
    isRegionState(v.left) &&
    isRegionState(v.right) &&
    isRibbonState(v.ribbon) &&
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
    if (!raw) return structuredClone(DEFAULT_ROOT_STATE);
    const parsed: unknown = JSON.parse(raw);
    return isRootState(parsed) ? parsed : structuredClone(DEFAULT_ROOT_STATE);
  } catch {
    return structuredClone(DEFAULT_ROOT_STATE);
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

export function switchWorkspace(root: RootState, name: string): RootState {
  if (!(name in root.workspaces)) {
    throw new Error(`Workspace "${name}" does not exist`);
  }
  return { ...root, active: name };
}

export function createWorkspace(root: RootState, name: string): RootState {
  if (!name || name in root.workspaces) {
    throw new Error(`Invalid or duplicate workspace name "${name}"`);
  }
  return {
    workspaces: { ...root.workspaces, [name]: buildDefaultWorkspace() },
    active: name,
  };
}

export function deleteWorkspace(root: RootState, name: string): RootState {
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

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test src/workspace/state.test.ts`
Expected: PASS — 10 pass, 0 fail.

- [ ] **Step 5: Run the full test suite**

Run: `npm test`
Expected: PASS — all of `paneModel.test.ts` and `state.test.ts` green.

- [ ] **Step 6: Commit**

```bash
git add src/workspace/state.ts src/workspace/state.test.ts
git commit -m "Replace flat workspace state with recursive RootState model"
```

---

### Task 4: PaneTree — split rendering and resize

**Files:**
- Create: `src/workspace/PaneTree.ts`
- Create: `src/workspace/workspace.css` (fresh file — the version from the superseded plan was never committed)
- Modify: `src/main.ts` (temporary manual-verification harness, replaced in Task 9)

**Interfaces:**
- Consumes: `PaneNode`, `SplitNode`, `TabsNode`, `resizeSplit` from `paneModel.ts`; `clamp` from `state.ts`.
- Produces: `interface PaneTreeOptions { root: PaneNode; onChange: (root: PaneNode) => void }`, `class PaneTree { readonly el: HTMLElement; constructor(options: PaneTreeOptions) }`. Task 5 extends the same class (tabs rendering); Task 6's `Region` is the real consumer of this constructor going forward.

- [ ] **Step 1: Create the stylesheet with split/resize styling**

Create `src/workspace/workspace.css`:

```css
:root {
  --ribbon-width: 44px;
  --statusbar-height: 28px;
  --sidebar-collapsed-width: 40px;
}

html,
body {
  margin: 0;
  height: 100%;
}

#app {
  height: 100vh;
}

.pane-tree {
  height: 100%;
  display: flex;
}

.pane-split {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.pane-split--horizontal {
  flex-direction: row;
}

.pane-split--vertical {
  flex-direction: column;
}

.pane-split__child {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.pane-split__handle {
  flex: none;
  background: transparent;
}

.pane-split__handle--horizontal {
  width: 4px;
  cursor: col-resize;
}

.pane-split__handle--vertical {
  height: 4px;
  cursor: row-resize;
}

.pane-split__handle:hover,
.pane-split__handle--active {
  background: #7f6df2;
}

.pane-tabs-stub {
  display: flex;
  align-items: center;
  justify-content: center;
  color: #8a8a8a;
  font-size: 12px;
}
```

- [ ] **Step 2: Implement `PaneTree.ts` (split rendering + resize; tabs are a stub for now)**

Create `src/workspace/PaneTree.ts`:

```ts
import type { PaneNode, SplitNode } from './paneModel.ts';
import { resizeSplit } from './paneModel.ts';
import { clamp } from './state.ts';

const MIN_PANE_FRACTION = 0.1;

export interface PaneTreeOptions {
  root: PaneNode;
  onChange: (root: PaneNode) => void;
}

export class PaneTree {
  readonly el: HTMLElement;
  private root: PaneNode;
  private onChange: (root: PaneNode) => void;

  constructor(options: PaneTreeOptions) {
    this.root = options.root;
    this.onChange = options.onChange;
    this.el = document.createElement('div');
    this.el.className = 'pane-tree';
    this.render();
  }

  private render(): void {
    this.el.innerHTML = '';
    this.el.appendChild(this.renderNode(this.root));
  }

  private renderNode(node: PaneNode): HTMLElement {
    if (node.type === 'split') return this.renderSplit(node);
    const stub = document.createElement('div');
    stub.className = 'pane-split__child pane-tabs-stub';
    stub.textContent = `tabs:${node.id}`;
    return stub;
  }

  private renderSplit(node: SplitNode): HTMLElement {
    const el = document.createElement('div');
    el.className = `pane-split pane-split--${node.direction}`;

    node.children.forEach((child, index) => {
      const childEl = this.renderNode(child);
      childEl.classList.add('pane-split__child');
      childEl.style.flexBasis = `${node.sizes[index] * 100}%`;
      el.appendChild(childEl);

      if (index < node.children.length - 1) {
        const handle = document.createElement('div');
        handle.className = `pane-split__handle pane-split__handle--${node.direction}`;
        handle.addEventListener('pointerdown', (e) => this.handleResizeStart(e, node, index, handle));
        el.appendChild(handle);
      }
    });

    return el;
  }

  // Pointer capture is bound to this exact `handle` element reference and
  // keeps delivering move/up events to it even though `render()` tears down
  // and rebuilds the DOM (including a brand new handle element) on every
  // frame of the drag — verified manually in Task 4's Step 4.
  private handleResizeStart(
    event: PointerEvent,
    split: SplitNode,
    index: number,
    handle: HTMLElement,
  ): void {
    event.preventDefault();
    const container = handle.parentElement;
    if (!container) return;
    const containerRect = container.getBoundingClientRect();
    const containerSize = split.direction === 'horizontal' ? containerRect.width : containerRect.height;
    const startPos = split.direction === 'horizontal' ? event.clientX : event.clientY;
    const startSizes = [...split.sizes];
    const a = index;
    const b = index + 1;

    handle.setPointerCapture(event.pointerId);
    handle.classList.add('pane-split__handle--active');

    const handleMove = (moveEvent: PointerEvent) => {
      const pos = split.direction === 'horizontal' ? moveEvent.clientX : moveEvent.clientY;
      const deltaFraction = (pos - startPos) / containerSize;
      const pairTotal = startSizes[a] + startSizes[b];
      const newA = clamp(startSizes[a] + deltaFraction, MIN_PANE_FRACTION, pairTotal - MIN_PANE_FRACTION);
      const sizes = [...startSizes];
      sizes[a] = newA;
      sizes[b] = pairTotal - newA;
      this.root = resizeSplit(this.root, split.id, sizes);
      this.render();
    };

    const handleUp = () => {
      handle.releasePointerCapture(event.pointerId);
      handle.removeEventListener('pointermove', handleMove);
      handle.removeEventListener('pointerup', handleUp);
      this.onChange(this.root);
    };

    handle.addEventListener('pointermove', handleMove);
    handle.addEventListener('pointerup', handleUp);
  }
}
```

- [ ] **Step 3: Temporary manual-verification harness in `main.ts`**

Replace `src/main.ts` entirely (this is temporary scaffolding — Task 9 replaces it with the real `Workspace`):

```ts
import './workspace/workspace.css'
import { PaneTree } from './workspace/PaneTree.ts'
import { createLeaf, createTabs, createSplit } from './workspace/paneModel.ts'

const root = createSplit('horizontal', [
  createSplit('vertical', [createTabs([createLeaf('A')]), createTabs([createLeaf('B')])]),
  createTabs([createLeaf('C')]),
])

const tree = new PaneTree({ root, onChange: (r) => console.log('tree changed', r) })
document.querySelector<HTMLDivElement>('#app')!.appendChild(tree.el)
```

- [ ] **Step 4: Manually verify split rendering and resize**

Run: `npm run dev`, open the browser.
Expected: A left column split vertically into two stacked panes ("tabs:<id>" stub text, roughly equal height) and a right column ("tabs:<id>" stub text) taking the remaining width — three panes total, in an "L" arrangement. Hovering a divider between panes shows a purple resize cursor line. Dragging the vertical divider between the top-left and bottom-left stub panes resizes them live and holds after release; dragging the horizontal divider between the left column and the right pane does the same. Try to drag a pane below ~10% of its split — it should stop shrinking there instead of vanishing. No console errors.

- [ ] **Step 5: Commit**

```bash
git add src/workspace/PaneTree.ts src/workspace/workspace.css src/main.ts
git commit -m "Add PaneTree split rendering with drag-to-resize"
```

---

### Task 5: PaneTree — tabs rendering (strip, content, add/close)

**Files:**
- Modify: `src/workspace/paneModel.ts` (add `activateTab`)
- Modify: `src/workspace/paneModel.test.ts`
- Modify: `src/workspace/PaneTree.ts`
- Modify: `src/workspace/workspace.css`

**Interfaces:**
- Produces (new in `paneModel.ts`): `activateTab(root: PaneNode, tabsId: string, leafId: string): PaneNode`.
- `PaneTree`'s public constructor/`el` are unchanged; this task replaces the internal tabs-stub renderer with a real one.

- [ ] **Step 1: Write the failing test for `activateTab`**

Append to `src/workspace/paneModel.test.ts` (add `activateTab` to the existing import list from `./paneModel.ts`):

```ts
test('activateTab updates only the matching tabs node', () => {
  const leafA = createLeaf('A');
  const leafB = createLeaf('B');
  const tabsA = createTabs([leafA]);
  const tabsB = createTabs([leafB]);
  const root = createSplit('horizontal', [tabsA, tabsB]);
  const result = activateTab(root, tabsB.id, leafB.id) as ReturnType<typeof createSplit>;
  assert.equal((result.children[1] as ReturnType<typeof createTabs>).activeId, leafB.id);
  assert.equal((result.children[0] as ReturnType<typeof createTabs>).activeId, tabsA.activeId);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test src/workspace/paneModel.test.ts`
Expected: FAIL — `activateTab` is not exported yet.

- [ ] **Step 3: Implement `activateTab`**

Append to `src/workspace/paneModel.ts`:

```ts
export function activateTab(root: PaneNode, tabsId: string, leafId: string): PaneNode {
  if (root.type === 'tabs') {
    if (root.id !== tabsId) return root;
    return { ...root, activeId: leafId };
  }
  return { ...root, children: root.children.map((child) => activateTab(child, tabsId, leafId)) };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `node --test src/workspace/paneModel.test.ts`
Expected: PASS — 15 pass, 0 fail.

- [ ] **Step 5: Replace the tabs stub in `PaneTree.ts` with a real renderer**

Modify `src/workspace/PaneTree.ts` — replace the whole file:

```ts
import type { PaneNode, SplitNode, TabsNode } from './paneModel.ts';
import {
  resizeSplit,
  findTabsNode,
  removeLeaf,
  insertLeafIntoTabs,
  activateTab,
  createLeaf,
} from './paneModel.ts';
import { clamp } from './state.ts';

const MIN_PANE_FRACTION = 0.1;

export interface PaneTreeOptions {
  root: PaneNode;
  onChange: (root: PaneNode) => void;
}

export class PaneTree {
  readonly el: HTMLElement;
  private root: PaneNode;
  private onChange: (root: PaneNode) => void;

  constructor(options: PaneTreeOptions) {
    this.root = options.root;
    this.onChange = options.onChange;
    this.el = document.createElement('div');
    this.el.className = 'pane-tree';
    this.render();
  }

  private render(): void {
    this.el.innerHTML = '';
    this.el.appendChild(this.renderNode(this.root));
  }

  private renderNode(node: PaneNode): HTMLElement {
    return node.type === 'split' ? this.renderSplit(node) : this.renderTabs(node);
  }

  private renderSplit(node: SplitNode): HTMLElement {
    const el = document.createElement('div');
    el.className = `pane-split pane-split--${node.direction}`;

    node.children.forEach((child, index) => {
      const childEl = this.renderNode(child);
      childEl.classList.add('pane-split__child');
      childEl.style.flexBasis = `${node.sizes[index] * 100}%`;
      el.appendChild(childEl);

      if (index < node.children.length - 1) {
        const handle = document.createElement('div');
        handle.className = `pane-split__handle pane-split__handle--${node.direction}`;
        handle.addEventListener('pointerdown', (e) => this.handleResizeStart(e, node, index, handle));
        el.appendChild(handle);
      }
    });

    return el;
  }

  private renderTabs(node: TabsNode): HTMLElement {
    const container = document.createElement('div');
    container.className = 'pane-tabs';

    const strip = document.createElement('div');
    strip.className = 'pane-tabs__strip';

    for (const leaf of node.children) {
      const tabEl = document.createElement('div');
      tabEl.className = 'pane-tabs__tab';
      tabEl.classList.toggle('pane-tabs__tab--active', leaf.id === node.activeId);
      tabEl.addEventListener('click', () => this.setActiveTab(node.id, leaf.id));

      const titleEl = document.createElement('span');
      titleEl.textContent = leaf.state.state.title;

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'pane-tabs__tab-close';
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeTab(leaf.id);
      });

      tabEl.append(titleEl, closeBtn);
      strip.appendChild(tabEl);
    }

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'pane-tabs__add';
    addBtn.textContent = '+';
    addBtn.title = '新建占位标签页';
    addBtn.addEventListener('click', () => this.addTab(node.id));
    strip.appendChild(addBtn);

    const content = document.createElement('div');
    content.className = 'pane-tabs__content';
    const activeLeaf = node.children.find((leaf) => leaf.id === node.activeId);
    content.textContent = activeLeaf
      ? `占位内容区 - "${activeLeaf.state.state.title}" 尚未接入编辑器`
      : '没有打开的标签页';

    container.append(strip, content);
    return container;
  }

  private setActiveTab(tabsId: string, leafId: string): void {
    this.root = activateTab(this.root, tabsId, leafId);
    this.render();
    this.onChange(this.root);
  }

  private addTab(tabsId: string): void {
    const tabsNode = findTabsNode(this.root, tabsId);
    if (!tabsNode) return;
    const leaf = createLeaf(`Untitled ${tabsNode.children.length + 1}`);
    this.root = insertLeafIntoTabs(this.root, tabsId, leaf, tabsNode.children.length);
    this.render();
    this.onChange(this.root);
  }

  private closeTab(leafId: string): void {
    const result = removeLeaf(this.root, leafId);
    // Closing the last leaf in the whole region has no defined empty state
    // yet, so it's a deliberate no-op rather than modeling a null tree.
    if (!result) return;
    this.root = result;
    this.render();
    this.onChange(this.root);
  }

  private handleResizeStart(
    event: PointerEvent,
    split: SplitNode,
    index: number,
    handle: HTMLElement,
  ): void {
    event.preventDefault();
    const container = handle.parentElement;
    if (!container) return;
    const containerRect = container.getBoundingClientRect();
    const containerSize = split.direction === 'horizontal' ? containerRect.width : containerRect.height;
    const startPos = split.direction === 'horizontal' ? event.clientX : event.clientY;
    const startSizes = [...split.sizes];
    const a = index;
    const b = index + 1;

    handle.setPointerCapture(event.pointerId);
    handle.classList.add('pane-split__handle--active');

    const handleMove = (moveEvent: PointerEvent) => {
      const pos = split.direction === 'horizontal' ? moveEvent.clientX : moveEvent.clientY;
      const deltaFraction = (pos - startPos) / containerSize;
      const pairTotal = startSizes[a] + startSizes[b];
      const newA = clamp(startSizes[a] + deltaFraction, MIN_PANE_FRACTION, pairTotal - MIN_PANE_FRACTION);
      const sizes = [...startSizes];
      sizes[a] = newA;
      sizes[b] = pairTotal - newA;
      this.root = resizeSplit(this.root, split.id, sizes);
      this.render();
    };

    const handleUp = () => {
      handle.releasePointerCapture(event.pointerId);
      handle.removeEventListener('pointermove', handleMove);
      handle.removeEventListener('pointerup', handleUp);
      this.onChange(this.root);
    };

    handle.addEventListener('pointermove', handleMove);
    handle.addEventListener('pointerup', handleUp);
  }
}
```

- [ ] **Step 6: Add tabs styling**

Append to `src/workspace/workspace.css`:

```css
.pane-tabs {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: #1e1e1e;
}

.pane-tabs__strip {
  display: flex;
  align-items: center;
  border-bottom: 1px solid #363636;
  flex-shrink: 0;
  overflow-x: auto;
}

.pane-tabs__tab {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-right: 1px solid #363636;
  cursor: pointer;
  white-space: nowrap;
  color: #dcddde;
  font-size: 12px;
}

.pane-tabs__tab--active {
  background: #2c2c2c;
}

.pane-tabs__tab-close {
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-size: 11px;
  line-height: 1;
}

.pane-tabs__add {
  border: none;
  background: transparent;
  color: #dcddde;
  cursor: pointer;
  padding: 6px 10px;
}

.pane-tabs__content {
  flex: 1;
  padding: 16px;
  overflow: auto;
  color: #8a8a8a;
  font-size: 13px;
}
```

Remove the now-unused `.pane-tabs-stub` rule from `workspace.css` (it was only for Task 4's placeholder).

- [ ] **Step 7: Manually verify**

Run: `npm run dev`, open the browser (same three-pane harness from Task 4, now with real tab strips).
Expected: Each of the three panes shows a tab strip with one tab ("A", "B", or "C") plus a "+" button, and a content pane below showing `占位内容区 - "A" 尚未接入编辑器` etc. Clicking "+" in a pane adds "Untitled 1", switches to it, and updates the content text. Clicking between tabs switches the active one and its content. Clicking "×" closes a tab and falls back to a neighbor when more than one tab remains. Closing a pane's very last tab is a deliberate no-op (per this task's design) — the tab stays put instead of leaving an empty pane, so "没有打开的标签页" should never actually appear in this harness. Resize handles from Task 4 still work.

- [ ] **Step 8: Commit**

```bash
git add src/workspace/paneModel.ts src/workspace/paneModel.test.ts src/workspace/PaneTree.ts src/workspace/workspace.css
git commit -m "Add PaneTree tabs rendering with add/switch/close"
```

---

### Task 6: Region — collapse, outer resize, collapsed rail

**Files:**
- Modify: `src/workspace/PaneTree.ts` (add a public `setRoot` method)
- Create: `src/workspace/Region.ts`
- Modify: `src/workspace/workspace.css`
- Modify: `src/main.ts` (temporary harness, replaced in Task 9)

**Interfaces:**
- Consumes: `RegionState` from `state.ts`; `collectLeaves`, `findLeafOwner`, `activateTab` from `paneModel.ts`; `PaneTree` from `PaneTree.ts`.
- Produces: `type RegionKind = 'left' | 'right' | 'main'`, `interface RegionOptions { kind: RegionKind; initial: RegionState; onChange: (state: RegionState) => void }`, `class Region { readonly el: HTMLElement; constructor(options: RegionOptions) }`. `Workspace.ts` (Task 9) is the consumer.

- [ ] **Step 1: Add `setRoot` to `PaneTree`**

Modify `src/workspace/PaneTree.ts` — add this public method to the `PaneTree` class (anywhere inside the class body, e.g. right after the constructor):

```ts
  setRoot(root: PaneNode): void {
    this.root = root;
    this.render();
  }
```

- [ ] **Step 2: Implement `Region.ts`**

Create `src/workspace/Region.ts`:

```ts
import type { PaneNode } from './paneModel.ts';
import { collectLeaves, findLeafOwner, activateTab } from './paneModel.ts';
import type { RegionState } from './state.ts';
import { SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH, clamp } from './state.ts';
import { PaneTree } from './PaneTree.ts';

export type RegionKind = 'left' | 'right' | 'main';

export interface RegionOptions {
  kind: RegionKind;
  initial: RegionState;
  onChange: (state: RegionState) => void;
}

export class Region {
  readonly el: HTMLElement;
  private kind: RegionKind;
  private state: RegionState;
  private onChange: (state: RegionState) => void;
  private paneTree: PaneTree;
  private bodyEl: HTMLElement;
  private railEl: HTMLElement | null;

  constructor(options: RegionOptions) {
    this.kind = options.kind;
    this.state = { ...options.initial };
    this.onChange = options.onChange;
    this.railEl = null;

    this.el = document.createElement('div');
    this.el.className = `workspace-region workspace-region--${this.kind}`;
    if (this.kind !== 'main') {
      this.el.style.setProperty('--region-width', `${this.state.width}px`);
    }

    this.bodyEl = document.createElement('div');
    this.bodyEl.className = 'workspace-region__body';

    this.paneTree = new PaneTree({
      root: this.state.root,
      onChange: (root: PaneNode) => {
        this.state.root = root;
        this.onChange({ ...this.state });
      },
    });
    this.bodyEl.appendChild(this.paneTree.el);

    if (this.kind === 'main') {
      this.el.appendChild(this.bodyEl);
      return;
    }

    const header = this.buildHeader();
    this.railEl = this.buildRail();
    const resizer = this.buildResizer();
    this.el.append(header, this.railEl, this.bodyEl, resizer);
    this.applyCollapsedUI();
  }

  private buildHeader(): HTMLElement {
    const header = document.createElement('div');
    header.className = 'workspace-region__header';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'workspace-region__collapse-toggle';
    toggle.textContent = '«';
    toggle.title = '折叠/展开';
    toggle.addEventListener('click', () => this.setCollapsed(!this.state.collapsed));
    header.appendChild(toggle);
    return header;
  }

  private buildRail(): HTMLElement {
    const rail = document.createElement('div');
    rail.className = 'workspace-region__rail';
    return rail;
  }

  private renderRail(): void {
    if (!this.railEl) return;
    this.railEl.innerHTML = '';
    for (const leaf of collectLeaves(this.state.root)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'workspace-region__rail-icon';
      btn.textContent = leaf.state.state.title.charAt(0).toUpperCase();
      btn.title = leaf.state.state.title;
      btn.addEventListener('click', () => this.expandAndFocus(leaf.id));
      this.railEl.appendChild(btn);
    }
  }

  private expandAndFocus(leafId: string): void {
    const owner = findLeafOwner(this.state.root, leafId);
    if (owner) {
      this.state.root = activateTab(this.state.root, owner.id, leafId);
      this.paneTree.setRoot(this.state.root);
    }
    this.setCollapsed(false);
  }

  private setCollapsed(collapsed: boolean): void {
    this.state.collapsed = collapsed;
    this.applyCollapsedUI();
    this.onChange({ ...this.state });
  }

  private applyCollapsedUI(): void {
    this.el.classList.toggle('workspace-region--collapsed', this.state.collapsed);
    this.renderRail();
  }

  private buildResizer(): HTMLElement {
    const resizer = document.createElement('div');
    resizer.className = 'workspace-region__resizer';
    resizer.addEventListener('pointerdown', (e) => this.handleResizeStart(e, resizer));
    return resizer;
  }

  private handleResizeStart(event: PointerEvent, resizer: HTMLElement): void {
    event.preventDefault();
    resizer.setPointerCapture(event.pointerId);
    resizer.classList.add('workspace-region__resizer--active');
    const startX = event.clientX;
    const startWidth = this.state.width;
    let finalWidth = startWidth;

    const handleMove = (moveEvent: PointerEvent) => {
      const delta = this.kind === 'left' ? moveEvent.clientX - startX : startX - moveEvent.clientX;
      finalWidth = clamp(startWidth + delta, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH);
      this.el.style.setProperty('--region-width', `${finalWidth}px`);
    };

    const handleUp = () => {
      resizer.classList.remove('workspace-region__resizer--active');
      resizer.releasePointerCapture(event.pointerId);
      resizer.removeEventListener('pointermove', handleMove);
      resizer.removeEventListener('pointerup', handleUp);
      this.state.width = finalWidth;
      this.onChange({ ...this.state });
    };

    resizer.addEventListener('pointermove', handleMove);
    resizer.addEventListener('pointerup', handleUp);
  }
}
```

- [ ] **Step 3: Add Region styling**

Append to `src/workspace/workspace.css`:

```css
.workspace-region {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: #262626;
  position: relative;
  overflow: hidden;
}

.workspace-region--left,
.workspace-region--right {
  width: var(--region-width);
}

.workspace-region--main {
  flex: 1;
  min-width: 0;
}

.workspace-region__header {
  display: flex;
  justify-content: flex-end;
  border-bottom: 1px solid #363636;
  flex-shrink: 0;
}

.workspace-region__collapse-toggle {
  border: none;
  background: transparent;
  color: #dcddde;
  cursor: pointer;
  width: 24px;
  height: 24px;
}

.workspace-region__body {
  flex: 1;
  min-height: 0;
}

.workspace-region__rail {
  display: none;
  flex-direction: column;
  padding: 4px 0;
}

.workspace-region--collapsed {
  width: var(--sidebar-collapsed-width) !important;
}

.workspace-region--collapsed .workspace-region__body {
  display: none;
}

.workspace-region--collapsed .workspace-region__rail {
  display: flex;
}

.workspace-region__rail-icon {
  border: none;
  background: transparent;
  color: #dcddde;
  cursor: pointer;
  width: 28px;
  height: 28px;
  align-self: center;
}

.workspace-region__resizer {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 4px;
  cursor: col-resize;
}

.workspace-region--left .workspace-region__resizer {
  right: -2px;
}

.workspace-region--right .workspace-region__resizer {
  left: -2px;
}

.workspace-region__resizer:hover,
.workspace-region__resizer--active {
  background: #7f6df2;
}

.workspace-region--collapsed .workspace-region__resizer {
  display: none;
}
```

- [ ] **Step 4: Temporary harness update**

Replace `src/main.ts` entirely:

```ts
import './workspace/workspace.css'
import { Region } from './workspace/Region.ts'
import { DEFAULT_ROOT_STATE, getActiveWorkspace } from './workspace/state.ts'

const ws = getActiveWorkspace(DEFAULT_ROOT_STATE)
const app = document.querySelector<HTMLDivElement>('#app')!
app.style.display = 'flex'
app.style.height = '100vh'

const left = new Region({ kind: 'left', initial: ws.left, onChange: (s) => console.log('left changed', s) })
const main = new Region({ kind: 'main', initial: ws.main, onChange: (s) => console.log('main changed', s) })
const right = new Region({ kind: 'right', initial: ws.right, onChange: (s) => console.log('right changed', s) })

app.append(left.el, main.el, right.el)
```

- [ ] **Step 5: Manually verify**

Run: `npm run dev`, open the browser.
Expected: Left region shows "Files"/"Search" tabs (~300px), right region shows "Outline"/"Backlinks" tabs (~300px), main region shows "Untitled" filling the remaining width. Each of left/right has a "«" button in its header — clicking it shrinks that region to a narrow rail showing single-letter icon buttons for every leaf (e.g. "F"/"S" on the left); clicking a rail icon expands the region back and activates that tab. Dragging the edge between left/main resizes the left region live (right-edge resizer, dragging right grows it); same for right/main on the right region's left edge. Widths clamp at 200px/600px. No console errors.

- [ ] **Step 6: Commit**

```bash
git add src/workspace/PaneTree.ts src/workspace/Region.ts src/workspace/workspace.css src/main.ts
git commit -m "Add Region wrapper with collapse rail and outer resize"
```

---

### Task 7: Ribbon (baseline registry, no hidden items yet)

**Files:**
- Create: `src/workspace/Ribbon.ts`
- Modify: `src/workspace/workspace.css`

**Interfaces:**
- Produces: `interface RibbonIconOptions { id: string; label: string; onClick: () => void }`, `class Ribbon { readonly el: HTMLElement; addIcon(options: RibbonIconOptions): void; removeIcon(id: string): void }`. Task 9 wires this into `Workspace`; Task 15 extends it with hidden-item persistence.

- [ ] **Step 1: Implement `Ribbon.ts`**

Create `src/workspace/Ribbon.ts`:

```ts
export interface RibbonIconOptions {
  id: string;
  label: string;
  onClick: () => void;
}

export class Ribbon {
  readonly el: HTMLElement;
  private icons = new Map<string, HTMLButtonElement>();

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'workspace-ribbon';
  }

  addIcon(options: RibbonIconOptions): void {
    if (this.icons.has(options.id)) {
      throw new Error(`Ribbon icon "${options.id}" already exists`);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'workspace-ribbon__icon';
    btn.title = options.label;
    btn.textContent = options.label.charAt(0).toUpperCase();
    btn.addEventListener('click', options.onClick);
    this.el.appendChild(btn);
    this.icons.set(options.id, btn);
  }

  removeIcon(id: string): void {
    const btn = this.icons.get(id);
    if (!btn) return;
    btn.remove();
    this.icons.delete(id);
  }
}
```

- [ ] **Step 2: Add ribbon styling**

Append to `src/workspace/workspace.css`:

```css
.workspace-ribbon {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 8px 0;
  background: #262626;
  border-right: 1px solid #363636;
}

.workspace-ribbon__icon {
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: #dcddde;
  cursor: pointer;
  font-weight: 600;
}

.workspace-ribbon__icon:hover {
  background: #363636;
}
```

- [ ] **Step 3: Commit**

This class isn't wired into anything runnable yet (Task 9 does that), so there's nothing new to manually verify in isolation — commit directly.

```bash
git add src/workspace/Ribbon.ts src/workspace/workspace.css
git commit -m "Add pluggable Ribbon icon registry"
```

---

### Task 8: StatusBar

**Files:**
- Create: `src/workspace/StatusBar.ts`
- Modify: `src/workspace/workspace.css`

**Interfaces:**
- Produces: `class StatusBar { readonly el: HTMLElement; setLeft(content: string): void; setRight(content: string): void }`. Task 9 wires this into `Workspace`.

- [ ] **Step 1: Implement `StatusBar.ts`**

Create `src/workspace/StatusBar.ts`:

```ts
export class StatusBar {
  readonly el: HTMLElement;
  private leftEl: HTMLElement;
  private rightEl: HTMLElement;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'workspace-statusbar';

    this.leftEl = document.createElement('div');
    this.leftEl.className = 'workspace-statusbar__left';

    this.rightEl = document.createElement('div');
    this.rightEl.className = 'workspace-statusbar__right';

    this.el.append(this.leftEl, this.rightEl);
  }

  setLeft(content: string): void {
    this.leftEl.textContent = content;
  }

  setRight(content: string): void {
    this.rightEl.textContent = content;
  }
}
```

- [ ] **Step 2: Add status bar styling**

Append to `src/workspace/workspace.css`:

```css
.workspace-statusbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 10px;
  background: #262626;
  border-top: 1px solid #363636;
  font-size: 12px;
  color: #8a8a8a;
  height: var(--statusbar-height);
  box-sizing: border-box;
}
```

- [ ] **Step 3: Commit**

Not yet wired into anything runnable — commit directly.

```bash
git add src/workspace/StatusBar.ts src/workspace/workspace.css
git commit -m "Add StatusBar component with left/right slots"
```

---

### Task 9: Workspace — real grid shell wiring everything together

**Files:**
- Create: `src/workspace/Workspace.ts`
- Modify: `src/workspace/workspace.css`
- Modify: `src/main.ts` (final wiring — replaces every harness from Tasks 4/6)

**Interfaces:**
- Consumes: `Ribbon` (Task 7), `Region` (Task 6), `StatusBar` (Task 8), `loadState`/`saveState`/`getActiveWorkspace`/`RootState` (Task 3).
- Produces: `class Workspace { readonly el: HTMLElement; constructor(storage: Storage) }`.

- [ ] **Step 1: Implement `Workspace.ts`**

Create `src/workspace/Workspace.ts`:

```ts
import { Ribbon } from './Ribbon.ts';
import { Region } from './Region.ts';
import { StatusBar } from './StatusBar.ts';
import { loadState, saveState, getActiveWorkspace } from './state.ts';
import type { RootState, RegionState } from './state.ts';

export class Workspace {
  readonly el: HTMLElement;
  private storage: Storage;
  private root: RootState;
  private ribbon: Ribbon;
  private leftRegion: Region;
  private mainRegion: Region;
  private rightRegion: Region;
  private statusBar: StatusBar;

  constructor(storage: Storage) {
    this.storage = storage;
    this.root = loadState(storage);

    this.el = document.createElement('div');
    this.el.className = 'workspace';

    this.ribbon = new Ribbon();
    this.ribbon.addIcon({
      id: 'demo',
      label: 'Demo',
      onClick: () => console.log('ribbon demo icon clicked'),
    });

    const ws = getActiveWorkspace(this.root);

    this.leftRegion = new Region({
      kind: 'left',
      initial: ws.left,
      onChange: (s: RegionState) => {
        getActiveWorkspace(this.root).left = s;
        this.persist();
      },
    });

    this.mainRegion = new Region({
      kind: 'main',
      initial: ws.main,
      onChange: (s: RegionState) => {
        getActiveWorkspace(this.root).main = s;
        this.persist();
      },
    });

    this.rightRegion = new Region({
      kind: 'right',
      initial: ws.right,
      onChange: (s: RegionState) => {
        getActiveWorkspace(this.root).right = s;
        this.persist();
      },
    });

    this.statusBar = new StatusBar();
    this.statusBar.setLeft('cnote workspace');
    this.statusBar.setRight('就绪');

    this.el.append(
      this.ribbon.el,
      this.leftRegion.el,
      this.mainRegion.el,
      this.rightRegion.el,
      this.statusBar.el,
    );
  }

  private persist(): void {
    saveState(this.storage, this.root);
  }
}
```

- [ ] **Step 2: Add grid layout styling**

Append to `src/workspace/workspace.css`:

```css
.workspace {
  display: grid;
  grid-template-columns: var(--ribbon-width) auto minmax(0, 1fr) auto;
  grid-template-rows: minmax(0, 1fr) var(--statusbar-height);
  grid-template-areas:
    'ribbon left main right'
    'ribbon statusbar statusbar statusbar';
  height: 100%;
  font-family: system-ui, sans-serif;
  font-size: 13px;
  color: #dcddde;
  background: #1e1e1e;
}

.workspace-ribbon {
  grid-area: ribbon;
}

.workspace-region--left {
  grid-area: left;
}

.workspace-region--main {
  grid-area: main;
}

.workspace-region--right {
  grid-area: right;
}

.workspace-statusbar {
  grid-area: statusbar;
}
```

- [ ] **Step 3: Final `main.ts` wiring**

Replace `src/main.ts` entirely — this permanently replaces every temporary harness from Tasks 4 and 6:

```ts
import './workspace/workspace.css'
import { Workspace } from './workspace/Workspace.ts'

const app = document.querySelector<HTMLDivElement>('#app')!
app.innerHTML = ''
const workspace = new Workspace(window.localStorage)
app.appendChild(workspace.el)
```

- [ ] **Step 4: Manually verify the full shell**

Run: `npm run dev`, open the browser.
Expected: A fixed-width ribbon (single "D" demo icon) spans the full height, including alongside the status bar row. Left region ("Files"/"Search", ~300px), main region ("Untitled", filling remaining width), right region ("Outline"/"Backlinks", ~300px), and a full-width status bar (reading "cnote workspace" / "就绪") anchored under the three non-ribbon columns only — check carefully that the status bar does **not** extend under the ribbon column (this exact bug was caught and fixed once already during the superseded plan's Task 2). Collapse/resize/tab add-switch-close from Tasks 5–6 all still work in this real shell. No console errors.

- [ ] **Step 5: Commit**

```bash
git add src/workspace/Workspace.ts src/workspace/workspace.css src/main.ts
git commit -m "Wire Ribbon, Region x3, and StatusBar into the real Workspace grid shell"
```

---

### Task 10: Phase A checkpoint — persistence + full verification

**Files:** none (verification only; fix forward in the relevant file if something's broken).

- [ ] **Step 1: Verify persistence round-trips through the real shell**

Run: `npm run dev`, open the browser.
- Resize the left region to ~450px, switch its active tab to "Search".
- Collapse the right region.
- Add two tabs in the main region via "+", switch to the middle one.
- Reload the page.

Expected: every change above is restored exactly. Open devtools → Application/Storage → Local Storage, confirm `cnote:workspace` holds `{"workspaces":{"default":{...}},"active":"default"}` — a `RootState`, not the old flat shape.

- [ ] **Step 2: Run the full automated test suite**

Run: `npm test`
Expected: PASS — all of `paneModel.test.ts` and `state.test.ts` green (25 total tests).

- [ ] **Step 3: Run a TypeScript check**

Run: `npx tsc --noEmit`
Expected: no errors.

Phase A (recursive data model, static multi-region rendering, collapse, resize, tab add/switch/close, single-workspace persistence) is now complete and verified end-to-end. Task 11 adds drag-to-split; 12 adds tab reordering/cross-group move; 13 adds Ribbon hidden items; 14–15 add multi-workspace switching; 16 is final cleanup.

---

### Task 11: Drag-to-split

**Files:**
- Modify: `src/workspace/PaneTree.ts`
- Modify: `src/workspace/workspace.css`

**Interfaces:**
- Consumes: `findLeafOwner`, `findTabsNode`, `removeLeaf`, `insertLeafIntoTabs`, `splitTabs`, `Edge` from `paneModel.ts`.
- No change to `PaneTree`'s public constructor/`setRoot`/`el`.

- [ ] **Step 1: Replace `PaneTree.ts` with drag-to-split support**

Modify `src/workspace/PaneTree.ts` — replace the whole file:

```ts
import type { PaneNode, SplitNode, TabsNode, Edge } from './paneModel.ts';
import {
  resizeSplit,
  findTabsNode,
  findLeafOwner,
  removeLeaf,
  insertLeafIntoTabs,
  splitTabs,
  activateTab,
  createLeaf,
} from './paneModel.ts';
import { clamp } from './state.ts';

const MIN_PANE_FRACTION = 0.1;
const DRAG_MIME = 'application/x-cnote-leaf';

interface DragPayload {
  leafId: string;
  sourceTabsId: string;
}

export interface PaneTreeOptions {
  root: PaneNode;
  onChange: (root: PaneNode) => void;
}

export class PaneTree {
  readonly el: HTMLElement;
  private root: PaneNode;
  private onChange: (root: PaneNode) => void;

  constructor(options: PaneTreeOptions) {
    this.root = options.root;
    this.onChange = options.onChange;
    this.el = document.createElement('div');
    this.el.className = 'pane-tree';
    this.render();
  }

  setRoot(root: PaneNode): void {
    this.root = root;
    this.render();
  }

  private render(): void {
    this.el.innerHTML = '';
    this.el.appendChild(this.renderNode(this.root));
  }

  private renderNode(node: PaneNode): HTMLElement {
    return node.type === 'split' ? this.renderSplit(node) : this.renderTabs(node);
  }

  private renderSplit(node: SplitNode): HTMLElement {
    const el = document.createElement('div');
    el.className = `pane-split pane-split--${node.direction}`;

    node.children.forEach((child, index) => {
      const childEl = this.renderNode(child);
      childEl.classList.add('pane-split__child');
      childEl.style.flexBasis = `${node.sizes[index] * 100}%`;
      el.appendChild(childEl);

      if (index < node.children.length - 1) {
        const handle = document.createElement('div');
        handle.className = `pane-split__handle pane-split__handle--${node.direction}`;
        handle.addEventListener('pointerdown', (e) => this.handleResizeStart(e, node, index, handle));
        el.appendChild(handle);
      }
    });

    return el;
  }

  private renderTabs(node: TabsNode): HTMLElement {
    const container = document.createElement('div');
    container.className = 'pane-tabs';

    const strip = document.createElement('div');
    strip.className = 'pane-tabs__strip';

    for (const leaf of node.children) {
      const tabEl = document.createElement('div');
      tabEl.className = 'pane-tabs__tab';
      tabEl.classList.toggle('pane-tabs__tab--active', leaf.id === node.activeId);
      tabEl.draggable = true;
      tabEl.addEventListener('click', () => this.setActiveTab(node.id, leaf.id));
      tabEl.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData(DRAG_MIME, JSON.stringify({ leafId: leaf.id, sourceTabsId: node.id }));
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      });

      const titleEl = document.createElement('span');
      titleEl.textContent = leaf.state.state.title;

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'pane-tabs__tab-close';
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeTab(leaf.id);
      });

      tabEl.append(titleEl, closeBtn);
      strip.appendChild(tabEl);
    }

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'pane-tabs__add';
    addBtn.textContent = '+';
    addBtn.title = '新建占位标签页';
    addBtn.addEventListener('click', () => this.addTab(node.id));
    strip.appendChild(addBtn);

    const content = document.createElement('div');
    content.className = 'pane-tabs__content';
    const activeLeaf = node.children.find((leaf) => leaf.id === node.activeId);
    content.textContent = activeLeaf
      ? `占位内容区 - "${activeLeaf.state.state.title}" 尚未接入编辑器`
      : '没有打开的标签页';

    const overlay = document.createElement('div');
    overlay.className = 'pane-tabs__drop-overlay';
    content.appendChild(overlay);

    let currentEdge: Edge | null = null;

    content.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types.includes(DRAG_MIME)) return;
      e.preventDefault();
      const rect = content.getBoundingClientRect();
      currentEdge = this.computeEdgeZone(e.clientX, e.clientY, rect);
      this.showDropOverlay(overlay, currentEdge);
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
        this.handleDropOnContent(node.id, payload, currentEdge);
      }
      currentEdge = null;
    });

    container.append(strip, content);
    return container;
  }

  private computeEdgeZone(x: number, y: number, rect: DOMRect): Edge | null {
    const relX = (x - rect.left) / rect.width;
    const relY = (y - rect.top) / rect.height;
    if (relY < 0.25) return 'top';
    if (relY > 0.75) return 'bottom';
    if (relX < 0.25) return 'left';
    if (relX > 0.75) return 'right';
    return null;
  }

  private showDropOverlay(overlay: HTMLElement, edge: Edge | null): void {
    overlay.style.display = 'block';
    switch (edge) {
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
  }

  private handleDropOnContent(targetTabsId: string, payload: DragPayload, edge: Edge | null): void {
    if (payload.sourceTabsId === targetTabsId && edge === null) return;
    const owner = findLeafOwner(this.root, payload.leafId);
    const leaf = owner?.children.find((l) => l.id === payload.leafId);
    if (!owner || !leaf) return;

    const afterRemoval = removeLeaf(this.root, payload.leafId);
    if (!afterRemoval) return;
    const targetNode = findTabsNode(afterRemoval, targetTabsId);
    if (!targetNode) return; // target group no longer exists once the dragged leaf's own group was pruned

    this.root =
      edge === null
        ? insertLeafIntoTabs(afterRemoval, targetTabsId, leaf, targetNode.children.length)
        : splitTabs(afterRemoval, targetTabsId, edge, leaf);
    this.render();
    this.onChange(this.root);
  }

  private setActiveTab(tabsId: string, leafId: string): void {
    this.root = activateTab(this.root, tabsId, leafId);
    this.render();
    this.onChange(this.root);
  }

  private addTab(tabsId: string): void {
    const tabsNode = findTabsNode(this.root, tabsId);
    if (!tabsNode) return;
    const leaf = createLeaf(`Untitled ${tabsNode.children.length + 1}`);
    this.root = insertLeafIntoTabs(this.root, tabsId, leaf, tabsNode.children.length);
    this.render();
    this.onChange(this.root);
  }

  private closeTab(leafId: string): void {
    const result = removeLeaf(this.root, leafId);
    if (!result) return;
    this.root = result;
    this.render();
    this.onChange(this.root);
  }

  private handleResizeStart(
    event: PointerEvent,
    split: SplitNode,
    index: number,
    handle: HTMLElement,
  ): void {
    event.preventDefault();
    const container = handle.parentElement;
    if (!container) return;
    const containerRect = container.getBoundingClientRect();
    const containerSize = split.direction === 'horizontal' ? containerRect.width : containerRect.height;
    const startPos = split.direction === 'horizontal' ? event.clientX : event.clientY;
    const startSizes = [...split.sizes];
    const a = index;
    const b = index + 1;

    handle.setPointerCapture(event.pointerId);
    handle.classList.add('pane-split__handle--active');

    const handleMove = (moveEvent: PointerEvent) => {
      const pos = split.direction === 'horizontal' ? moveEvent.clientX : moveEvent.clientY;
      const deltaFraction = (pos - startPos) / containerSize;
      const pairTotal = startSizes[a] + startSizes[b];
      const newA = clamp(startSizes[a] + deltaFraction, MIN_PANE_FRACTION, pairTotal - MIN_PANE_FRACTION);
      const sizes = [...startSizes];
      sizes[a] = newA;
      sizes[b] = pairTotal - newA;
      this.root = resizeSplit(this.root, split.id, sizes);
      this.render();
    };

    const handleUp = () => {
      handle.releasePointerCapture(event.pointerId);
      handle.removeEventListener('pointermove', handleMove);
      handle.removeEventListener('pointerup', handleUp);
      this.onChange(this.root);
    };

    handle.addEventListener('pointermove', handleMove);
    handle.addEventListener('pointerup', handleUp);
  }
}
```

- [ ] **Step 2: Add drop-overlay styling**

Append to `src/workspace/workspace.css`:

```css
.pane-tabs__content {
  position: relative;
}

.pane-tabs__drop-overlay {
  position: absolute;
  display: none;
  background: rgba(127, 109, 242, 0.25);
  border: 2px solid #7f6df2;
  pointer-events: none;
  z-index: 10;
}
```

- [ ] **Step 3: Manually verify**

Run: `npm run dev`, open the browser (real shell from Task 9).
Expected: Dragging the "Search" tab from the left region and hovering over the main region's content pane shows a purple-tinted overlay: centered in the middle 50% of the pane, or a 25%-wide band on whichever edge (top/bottom/left/right) the pointer is near. Dropping on an edge splits the main region into two panes in that direction, with the moved tab in the new pane and its old tab removed from the left region (left region falls back to just "Files" — its remaining tab). Dropping in the center moves the tab into that pane's existing tab group instead of splitting. Reloading the page preserves the new split structure exactly (persistence already wired since Task 9). No console errors.

- [ ] **Step 4: Commit**

```bash
git add src/workspace/PaneTree.ts src/workspace/workspace.css
git commit -m "Add drag-to-split: drag a tab to a pane's edge to create a new split"
```

---

### Task 12: Tab reordering and cross-group move

**Files:**
- Modify: `src/workspace/PaneTree.ts`
- Modify: `src/workspace/workspace.css`

**Interfaces:**
- Consumes: `reorderTab` from `paneModel.ts` (new import; everything else already imported by Task 11).
- No change to `PaneTree`'s public constructor/`setRoot`/`el`.

- [ ] **Step 1: Add tab-strip as a drop target for reorder/cross-group move**

Modify `src/workspace/PaneTree.ts`:

Add `reorderTab` to the existing `paneModel.ts` import:

```ts
import {
  resizeSplit,
  findTabsNode,
  findLeafOwner,
  removeLeaf,
  insertLeafIntoTabs,
  splitTabs,
  reorderTab,
  activateTab,
  createLeaf,
} from './paneModel.ts';
```

In `renderTabs`, right after the `for (const leaf of node.children) { ... }` loop and before the `addBtn` block, insert the insertion-line element and the strip's own drag listeners:

```ts
    const insertionLine = document.createElement('div');
    insertionLine.className = 'pane-tabs__insertion-line';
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
      this.showInsertionLine(insertionLine, strip, tabEls, index);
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
        this.handleDropOnStrip(node.id, payload, currentInsertIndex);
      }
      currentInsertIndex = null;
    });
```

(`addBtn` still gets appended to `strip` right after this block, exactly as before.)

Add these two new private methods to the class, alongside `handleDropOnContent`:

```ts
  private showInsertionLine(
    line: HTMLElement,
    strip: HTMLElement,
    tabEls: HTMLElement[],
    index: number,
  ): void {
    line.style.display = 'block';
    const stripRect = strip.getBoundingClientRect();
    let x: number;
    if (tabEls.length === 0) {
      x = 0;
    } else if (index >= tabEls.length) {
      x = tabEls[tabEls.length - 1].getBoundingClientRect().right - stripRect.left;
    } else {
      x = tabEls[index].getBoundingClientRect().left - stripRect.left;
    }
    line.style.left = `${x}px`;
  }

  private handleDropOnStrip(targetTabsId: string, payload: DragPayload, insertIndex: number): void {
    const owner = findLeafOwner(this.root, payload.leafId);
    const leaf = owner?.children.find((l) => l.id === payload.leafId);
    if (!owner || !leaf) return;

    if (payload.sourceTabsId === targetTabsId) {
      this.root = reorderTab(this.root, targetTabsId, payload.leafId, insertIndex);
      this.render();
      this.onChange(this.root);
      return;
    }

    const afterRemoval = removeLeaf(this.root, payload.leafId);
    if (!afterRemoval) return;
    const targetNode = findTabsNode(afterRemoval, targetTabsId);
    if (!targetNode) return;
    const clampedIndex = Math.min(insertIndex, targetNode.children.length);
    this.root = insertLeafIntoTabs(afterRemoval, targetTabsId, leaf, clampedIndex);
    this.render();
    this.onChange(this.root);
  }
```

- [ ] **Step 2: Add insertion-line styling**

Append to `src/workspace/workspace.css`:

```css
.pane-tabs__strip {
  position: relative;
}

.pane-tabs__insertion-line {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: #7f6df2;
  display: none;
  pointer-events: none;
}
```

- [ ] **Step 3: Manually verify**

Run: `npm run dev`, open the browser.
Expected: Dragging a tab within its own strip and hovering between two other tabs shows a thin purple vertical line at that boundary; dropping there reorders the tab to that position. Dragging a tab from one pane's strip onto a *different* pane's strip (not its content area) moves the tab there without creating a new split, inserted at the position indicated by the insertion line; the source pane loses that tab (and is pruned if it was its last one, per Task 11's tree-surgery rules). Drag-to-split (Task 11, dropping on the content area) still works unchanged. No console errors.

- [ ] **Step 4: Commit**

```bash
git add src/workspace/PaneTree.ts src/workspace/workspace.css
git commit -m "Add tab reordering and cross-group move via tab-strip drop target"
```

---

### Task 13: Ribbon hidden items (right-click to hide, persisted)

**Files:**
- Modify: `src/workspace/Ribbon.ts`
- Modify: `src/workspace/Workspace.ts`

**Interfaces:**
- `Ribbon`'s constructor changes from zero-argument to
  `constructor(initialHidden: Record<string, boolean>, onVisibilityChange: (id: string, hidden: boolean) => void)`,
  and gains `setHiddenItems(hidden: Record<string, boolean>): void`. Both
  files change together in this task so the build stays green at every
  commit (an intermediate commit with only one of the two changes would not
  compile). Task 15 calls `setHiddenItems` again after a workspace switch.

- [ ] **Step 1: Extend `Ribbon.ts`**

Modify `src/workspace/Ribbon.ts` — replace the whole file:

```ts
export interface RibbonIconOptions {
  id: string;
  label: string;
  onClick: () => void;
}

export class Ribbon {
  readonly el: HTMLElement;
  private icons = new Map<string, HTMLButtonElement>();
  private hidden: Record<string, boolean>;
  private onVisibilityChange: (id: string, hidden: boolean) => void;

  constructor(
    initialHidden: Record<string, boolean>,
    onVisibilityChange: (id: string, hidden: boolean) => void,
  ) {
    this.hidden = { ...initialHidden };
    this.onVisibilityChange = onVisibilityChange;
    this.el = document.createElement('div');
    this.el.className = 'workspace-ribbon';
  }

  addIcon(options: RibbonIconOptions): void {
    if (this.icons.has(options.id)) {
      throw new Error(`Ribbon icon "${options.id}" already exists`);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'workspace-ribbon__icon';
    btn.title = options.label;
    btn.textContent = options.label.charAt(0).toUpperCase();
    btn.hidden = Boolean(this.hidden[options.id]);
    btn.addEventListener('click', options.onClick);
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const next = !this.hidden[options.id];
      this.hidden[options.id] = next;
      btn.hidden = next;
      this.onVisibilityChange(options.id, next);
    });
    this.el.appendChild(btn);
    this.icons.set(options.id, btn);
  }

  removeIcon(id: string): void {
    const btn = this.icons.get(id);
    if (!btn) return;
    btn.remove();
    this.icons.delete(id);
  }

  setHiddenItems(hidden: Record<string, boolean>): void {
    this.hidden = { ...hidden };
    for (const [id, btn] of this.icons) {
      btn.hidden = Boolean(this.hidden[id]);
    }
  }
}
```

- [ ] **Step 2: Wire the new constructor args and persistence into `Workspace.ts`**

Modify `src/workspace/Workspace.ts` — change only the `this.ribbon = new Ribbon(...)` construction (everything else stays as Task 9 left it):

```ts
    this.ribbon = new Ribbon(ws.ribbon.hiddenItems, (id, hidden) => {
      getActiveWorkspace(this.root).ribbon.hiddenItems[id] = hidden;
      this.persist();
    });
    this.ribbon.addIcon({
      id: 'demo',
      label: 'Demo',
      onClick: () => console.log('ribbon demo icon clicked'),
    });
```

(This must come after `const ws = getActiveWorkspace(this.root);` — move the `ws` declaration above the ribbon construction if it isn't already; in Task 9's version it was declared right after the ribbon block, so move it up to right after `this.el.className = 'workspace';`.)

- [ ] **Step 3: Manually verify**

Run: `npm run dev`, open the browser.
Expected: Right-clicking the ribbon's "D" (Demo) icon hides it immediately (no context menu popup — this is the deliberate simplification from the spec). Right-clicking again... there's no way to right-click a hidden icon since it's gone from the DOM. Reload the page — the icon stays hidden (check devtools → Local Storage → `cnote:workspace` → the active workspace's `ribbon.hiddenItems.demo` is `true`). To confirm it can be un-hidden, this task has no UI for that yet (real Obsidian's is via a settings toggle) — for verification purposes, run this in the devtools console to reset it: `localStorage.removeItem('cnote:workspace')` then reload. No console errors during either check.

- [ ] **Step 4: Commit**

```bash
git add src/workspace/Ribbon.ts src/workspace/Workspace.ts
git commit -m "Add ribbon icon hide-on-right-click, persisted per workspace"
```

---

### Task 14: WorkspaceSwitcher popover

**Files:**
- Create: `src/workspace/WorkspaceSwitcher.ts`
- Modify: `src/workspace/workspace.css`

**Interfaces:**
- Produces: `interface WorkspaceSwitcherOptions { getNames: () => string[]; getActive: () => string; onSwitch: (name: string) => void; onCreate: (name: string) => void; onDelete: (name: string) => void }`, `class WorkspaceSwitcher { readonly el: HTMLElement; constructor(options: WorkspaceSwitcherOptions); toggle(): void }`. Task 15 wires this into `Workspace`. Not yet mounted anywhere runnable — nothing to manually verify in isolation this task.

- [ ] **Step 1: Implement `WorkspaceSwitcher.ts`**

Create `src/workspace/WorkspaceSwitcher.ts`:

```ts
export interface WorkspaceSwitcherOptions {
  getNames: () => string[];
  getActive: () => string;
  onSwitch: (name: string) => void;
  onCreate: (name: string) => void;
  onDelete: (name: string) => void;
}

export class WorkspaceSwitcher {
  readonly el: HTMLElement;
  private options: WorkspaceSwitcherOptions;
  private listEl: HTMLElement;
  private inputEl: HTMLInputElement;
  private errorEl: HTMLElement;
  private isOpen: boolean;

  constructor(options: WorkspaceSwitcherOptions) {
    this.options = options;
    this.isOpen = false;

    this.el = document.createElement('div');
    this.el.className = 'workspace-switcher';
    this.el.style.display = 'none';

    this.listEl = document.createElement('div');
    this.listEl.className = 'workspace-switcher__list';

    const form = document.createElement('div');
    form.className = 'workspace-switcher__form';

    this.inputEl = document.createElement('input');
    this.inputEl.type = 'text';
    this.inputEl.placeholder = '新工作区名称';
    this.inputEl.className = 'workspace-switcher__input';

    const createBtn = document.createElement('button');
    createBtn.type = 'button';
    createBtn.textContent = '新建';
    createBtn.className = 'workspace-switcher__create';
    createBtn.addEventListener('click', () => this.handleCreate());

    form.append(this.inputEl, createBtn);

    this.errorEl = document.createElement('div');
    this.errorEl.className = 'workspace-switcher__error';

    this.el.append(this.listEl, form, this.errorEl);

    document.addEventListener('click', (e) => {
      if (!this.isOpen) return;
      const target = e.target as Node;
      if (!this.el.contains(target) && !(e.target as HTMLElement).closest('[data-workspace-switcher-toggle]')) {
        this.close();
      }
    });
  }

  toggle(): void {
    if (this.isOpen) {
      this.close();
    } else {
      this.openPanel();
    }
  }

  private openPanel(): void {
    this.isOpen = true;
    this.el.style.display = 'block';
    this.errorEl.textContent = '';
    this.renderList();
  }

  private close(): void {
    this.isOpen = false;
    this.el.style.display = 'none';
  }

  private renderList(): void {
    this.listEl.innerHTML = '';
    const names = this.options.getNames();
    const active = this.options.getActive();

    for (const name of names) {
      const row = document.createElement('div');
      row.className = 'workspace-switcher__row';
      row.classList.toggle('workspace-switcher__row--active', name === active);

      const label = document.createElement('span');
      label.textContent = name;
      label.className = 'workspace-switcher__row-label';
      label.addEventListener('click', () => {
        this.options.onSwitch(name);
        this.close();
      });

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.textContent = '×';
      deleteBtn.className = 'workspace-switcher__row-delete';
      deleteBtn.disabled = names.length <= 1;
      deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.options.onDelete(name);
        this.renderList();
      });

      row.append(label, deleteBtn);
      this.listEl.appendChild(row);
    }
  }

  private handleCreate(): void {
    const name = this.inputEl.value.trim();
    if (!name) {
      this.errorEl.textContent = '名称不能为空';
      return;
    }
    if (this.options.getNames().includes(name)) {
      this.errorEl.textContent = '该名称已存在';
      return;
    }
    this.options.onCreate(name);
    this.inputEl.value = '';
    this.errorEl.textContent = '';
    this.close();
  }
}
```

- [ ] **Step 2: Add popover styling**

Append to `src/workspace/workspace.css`:

```css
.workspace-switcher {
  position: fixed;
  top: 8px;
  left: calc(var(--ribbon-width) + 8px);
  width: 220px;
  background: #2c2c2c;
  border: 1px solid #363636;
  border-radius: 6px;
  padding: 8px;
  z-index: 100;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
}

.workspace-switcher__list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-bottom: 8px;
}

.workspace-switcher__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 6px;
  border-radius: 4px;
  cursor: pointer;
}

.workspace-switcher__row--active {
  background: #3a3a3a;
}

.workspace-switcher__row-label {
  flex: 1;
  color: #dcddde;
  font-size: 13px;
}

.workspace-switcher__row-delete {
  border: none;
  background: transparent;
  color: #dcddde;
  cursor: pointer;
}

.workspace-switcher__row-delete:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}

.workspace-switcher__form {
  display: flex;
  gap: 4px;
}

.workspace-switcher__input {
  flex: 1;
  min-width: 0;
  background: #1e1e1e;
  border: 1px solid #363636;
  color: #dcddde;
  border-radius: 4px;
  padding: 4px 6px;
}

.workspace-switcher__create {
  border: none;
  background: #7f6df2;
  color: #fff;
  border-radius: 4px;
  padding: 4px 8px;
  cursor: pointer;
}

.workspace-switcher__error {
  color: #e06c75;
  font-size: 12px;
  min-height: 14px;
  margin-top: 4px;
}
```

- [ ] **Step 3: Commit**

Not yet mounted — commit directly, no manual verification for this task in isolation.

```bash
git add src/workspace/WorkspaceSwitcher.ts src/workspace/workspace.css
git commit -m "Add WorkspaceSwitcher popover (list/switch/create/delete)"
```

---

### Task 15: Wire WorkspaceSwitcher into Workspace (rebuild-on-switch)

**Files:**
- Modify: `src/workspace/Ribbon.ts` (`addIcon` now returns the created button)
- Modify: `src/workspace/Workspace.ts`

**Interfaces:**
- `Ribbon.addIcon` changes from `(options): void` to `(options): HTMLButtonElement`. Both files change together so the build stays green at every commit.

- [ ] **Step 1: `addIcon` returns the button element**

Modify `src/workspace/Ribbon.ts` — change the `addIcon` method signature and its final lines:

```ts
  addIcon(options: RibbonIconOptions): HTMLButtonElement {
    if (this.icons.has(options.id)) {
      throw new Error(`Ribbon icon "${options.id}" already exists`);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'workspace-ribbon__icon';
    btn.title = options.label;
    btn.textContent = options.label.charAt(0).toUpperCase();
    btn.hidden = Boolean(this.hidden[options.id]);
    btn.addEventListener('click', options.onClick);
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const next = !this.hidden[options.id];
      this.hidden[options.id] = next;
      btn.hidden = next;
      this.onVisibilityChange(options.id, next);
    });
    this.el.appendChild(btn);
    this.icons.set(options.id, btn);
    return btn;
  }
```

(Everything else in `Ribbon.ts` from Task 13 stays as-is.)

- [ ] **Step 2: Rewrite `Workspace.ts`**

Modify `src/workspace/Workspace.ts` — replace the whole file:

```ts
import { Ribbon } from './Ribbon.ts';
import { Region } from './Region.ts';
import type { RegionKind } from './Region.ts';
import { StatusBar } from './StatusBar.ts';
import { WorkspaceSwitcher } from './WorkspaceSwitcher.ts';
import {
  loadState,
  saveState,
  getActiveWorkspace,
  switchWorkspace,
  createWorkspace,
  deleteWorkspace,
} from './state.ts';
import type { RootState, RegionState } from './state.ts';

export class Workspace {
  readonly el: HTMLElement;
  private storage: Storage;
  private root: RootState;
  private ribbon: Ribbon;
  private leftRegion: Region;
  private mainRegion: Region;
  private rightRegion: Region;
  private statusBar: StatusBar;
  private switcher: WorkspaceSwitcher;

  constructor(storage: Storage) {
    this.storage = storage;
    this.root = loadState(storage);

    this.el = document.createElement('div');
    this.el.className = 'workspace';

    const ws = getActiveWorkspace(this.root);

    this.ribbon = new Ribbon(ws.ribbon.hiddenItems, (id, hidden) => {
      getActiveWorkspace(this.root).ribbon.hiddenItems[id] = hidden;
      this.persist();
    });
    this.ribbon.addIcon({
      id: 'demo',
      label: 'Demo',
      onClick: () => console.log('ribbon demo icon clicked'),
    });
    const workspacesIconBtn = this.ribbon.addIcon({
      id: 'workspaces',
      label: 'Workspaces',
      onClick: () => this.switcher.toggle(),
    });
    workspacesIconBtn.setAttribute('data-workspace-switcher-toggle', '');

    this.leftRegion = this.createRegion('left', ws.left);
    this.mainRegion = this.createRegion('main', ws.main);
    this.rightRegion = this.createRegion('right', ws.right);

    this.statusBar = new StatusBar();
    this.statusBar.setLeft('cnote workspace');
    this.statusBar.setRight('就绪');

    this.switcher = new WorkspaceSwitcher({
      getNames: () => Object.keys(this.root.workspaces).sort(),
      getActive: () => this.root.active,
      onSwitch: (name) => this.switchTo(name),
      onCreate: (name) => this.createAndSwitch(name),
      onDelete: (name) => this.deleteAndMaybeRebuild(name),
    });

    this.el.append(
      this.ribbon.el,
      this.leftRegion.el,
      this.mainRegion.el,
      this.rightRegion.el,
      this.statusBar.el,
      this.switcher.el,
    );
  }

  private createRegion(kind: RegionKind, initial: RegionState): Region {
    return new Region({
      kind,
      initial,
      onChange: (s) => {
        const activeWs = getActiveWorkspace(this.root);
        activeWs[kind] = s;
        this.persist();
      },
    });
  }

  private switchTo(name: string): void {
    this.root = switchWorkspace(this.root, name);
    this.persist();
    this.rebuildFromActiveWorkspace();
  }

  private createAndSwitch(name: string): void {
    this.root = createWorkspace(this.root, name);
    this.persist();
    this.rebuildFromActiveWorkspace();
  }

  private deleteAndMaybeRebuild(name: string): void {
    const wasActive = this.root.active === name;
    try {
      this.root = deleteWorkspace(this.root, name);
    } catch {
      return; // only remaining workspace - the switcher UI already disables the delete button for this case
    }
    this.persist();
    if (wasActive) this.rebuildFromActiveWorkspace();
  }

  private rebuildFromActiveWorkspace(): void {
    const ws = getActiveWorkspace(this.root);
    const newLeft = this.createRegion('left', ws.left);
    const newMain = this.createRegion('main', ws.main);
    const newRight = this.createRegion('right', ws.right);
    this.leftRegion.el.replaceWith(newLeft.el);
    this.mainRegion.el.replaceWith(newMain.el);
    this.rightRegion.el.replaceWith(newRight.el);
    this.leftRegion = newLeft;
    this.mainRegion = newMain;
    this.rightRegion = newRight;
    this.ribbon.setHiddenItems(ws.ribbon.hiddenItems);
  }

  private persist(): void {
    getActiveWorkspace(this.root).mtime = Date.now();
    saveState(this.storage, this.root);
  }
}
```

- [ ] **Step 3: Manually verify**

Run: `npm run dev`, open the browser.
- Click the ribbon's "W" (Workspaces) icon — a popover opens near the top-left listing "default", with a disabled "×" (only one workspace exists).
- Type "work" in the input, click "新建" — the popover closes, and the shell rebuilds: since `createWorkspace` seeds a fresh default layout, left/main/right reset to "Files"/"Search", "Untitled", "Outline"/"Backlinks" (any splits/drags you made in "default" are gone from view, but still saved under it).
- Click the "W" icon again — both "default" and "work" are listed, "work" highlighted as active, both delete buttons enabled now.
- Click "default" — the shell rebuilds back to whatever layout state "default" had (including any splits/tab changes made to it earlier in this session, since those persisted under its own key).
- Click outside the popover — it closes without side effects. Click the "W" icon again immediately after — it reopens (confirms the outside-click-close listener doesn't also swallow the toggle's own click).
- Delete "work" via its "×" — its row disappears; if "work" was active, the shell rebuilds to "default" and its delete button is now disabled again (last remaining workspace).
- Reload the page — active workspace and its full layout are restored; check `localStorage`'s `cnote:workspace` → `active` matches what's on screen and `workspaces` has exactly the expected keys.

No console errors through any of the above.

- [ ] **Step 4: Commit**

```bash
git add src/workspace/Ribbon.ts src/workspace/Workspace.ts
git commit -m "Wire WorkspaceSwitcher into Workspace with rebuild-on-switch"
```

---

### Task 16: Cleanup leftover Vite template files and final verification

**Files:**
- Delete: `src/counter.ts`
- Delete: `src/style.css`
- Delete: `src/assets/hero.png`, `src/assets/typescript.svg`, `src/assets/vite.svg`
- Delete: `public/icons.svg`

**Interfaces:** none — dead code removal only. Nothing under `src/workspace/` or the final `src/main.ts` (Task 9) references any of these.

- [ ] **Step 1: Confirm nothing still references the old template files**

Run: `grep -rn "counter\|style.css\|hero.png\|typescript.svg\|vite.svg\|icons.svg" src/ index.html`
Expected: no matches.

- [ ] **Step 2: Delete the files**

```bash
git rm src/counter.ts src/style.css src/assets/hero.png src/assets/typescript.svg src/assets/vite.svg public/icons.svg
rmdir src/assets 2>/dev/null || true
```

- [ ] **Step 3: Run the full automated test suite**

Run: `npm test`
Expected: PASS — all of `paneModel.test.ts` and `state.test.ts` green.

- [ ] **Step 4: Run a TypeScript check**

Run: `npx tsc --noEmit`
Expected: no errors — confirms `noUnusedLocals`, `noUnusedParameters`, and `erasableSyntaxOnly` are satisfied across every file from Tasks 1–15.

- [ ] **Step 5: Full manual end-to-end verification**

Run: `npm run dev`, open the browser, and walk through every capability built across this plan in one pass:

- **Static tree (Phase A):** left/main/right regions render with their default tabs; add/switch/close tabs in any pane; collapse/expand and drag-resize both sidebars.
- **Drag-to-split (Phase B):** drag a tab to an edge of another pane; confirm the overlay and resulting split.
- **Reorder/cross-group move (Phase C):** drag a tab within its own strip to reorder; drag a tab onto a different pane's strip to move it there.
- **Ribbon hidden items (Phase D):** right-click the "Demo" icon, confirm it hides and stays hidden after reload.
- **Multi-workspace (Phase E):** create a second workspace, switch between them, confirm each keeps its own independent layout, delete one and confirm the shell rebuilds correctly.
- **Persistence:** reload the page at the end — every one of the above (active workspace, its tree shape, sidebar widths/collapse, ribbon hidden state) is restored exactly.

Expected: everything above works with no console errors at any point.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "Remove leftover Vite template scaffold files"
```
