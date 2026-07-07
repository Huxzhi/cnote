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
