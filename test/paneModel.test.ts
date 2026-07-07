import { test } from 'node:test';
import assert from 'node:assert/strict';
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
  activateTab,
} from '../src/workspace/paneModel.ts';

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
