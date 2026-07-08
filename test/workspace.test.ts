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
  clamp,
  loadState,
  saveState,
  buildDefaultRootState,
  getActiveWorkspace,
  activateWorkspaceState,
  addWorkspaceState,
  removeWorkspaceState,
  STORAGE_KEY,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_MAX_WIDTH,
  DEFAULT_WORKSPACE_NAME,
  PLACEHOLDER_VIEW_TYPE,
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
