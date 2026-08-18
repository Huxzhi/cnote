import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Workspace } from '../src/workspace/workspace.ts';
import { App } from '../src/App.ts';
import { TestOpfsVault } from './support/opfs.ts';

class MemoryStorage {
  store = new Map();
  getItem(key) { return this.store.has(key) ? this.store.get(key) : null; }
  setItem(key, value) { this.store.set(key, value); }
}

function makeApp(vault = new TestOpfsVault()) {
  const ws = new Workspace(new MemoryStorage());
  return { ws, app: new App(ws, vault), vault };
}

function markdownPaths(ws) {
  return ws
    .listLeaves()
    .filter((l) => l.view.type === 'markdown')
    .map((l) => l.view.state?.path);
}

test('App is permanently bound to its session Vault', () => {
  const vault = new TestOpfsVault();
  const { app } = makeApp(vault);
  assert.equal(app.vault, vault);
});

test('App delegates Vault Session switching to the bootstrap layer', () => {
  const { app } = makeApp();
  const requested = [];
  app.on('vault-switch-request', (kind) => requested.push(kind));
  app.requestVaultSwitch('local');
  app.requestVaultSwitch('opfs');
  assert.deepEqual(requested, ['local', 'opfs']);
});

test('App exposes database export as a core ribbon action', () => {
  const { ws } = makeApp();

  const action = ws
    .getRibbonActions()
    .find((candidate) => candidate.id === 'export-database');
  assert.equal(action?.title, '导出数据库到 .cnote');
  assert.equal(action?.position, 'bottom');
});

test('Workspace caches runtime leaves and exposes the owning App through them', () => {
  const { ws, app } = makeApp();
  const id = ws.createLeaf({ type: 'placeholder', title: 'runtime' });
  const first = ws.getOrCreateRuntimeLeaf(id);
  const second = ws.getOrCreateRuntimeLeaf(id);

  assert.equal(first, second);
  assert.equal(first?.app, app);
});

test('openFile dedupes; openViewTab dedupes', () => {
  const { ws, app } = makeApp();
  app.openFile('a.md');
  app.openFile('a.md');
  assert.deepEqual(markdownPaths(ws), ['a.md']);
  app.openViewTab('settings', '设置');
  app.openViewTab('settings', '设置');
  assert.equal(ws.listLeaves().filter((l) => l.view.type === 'settings').length, 1);
});

test('openFile routes registered extensions to their view type', () => {
  const { ws, app } = makeApp();
  const unregister = app.registerFileViewType('png', 'image');

  app.openFile('photo.png');
  app.openFile('photo.png');
  app.openFile('note.md');

  assert.equal(ws.listLeaves().filter((l) => l.view.type === 'image').length, 0);
  assert.deepEqual(markdownPaths(ws), ['note.md']);

  unregister();
  app.openFile('other.png');
  assert.deepEqual(markdownPaths(ws), ['other.png']);
});

test('openFile routes PDF files to the registered native PDF view', () => {
  const { ws, app } = makeApp();
  app.registerFileViewType('pdf', 'pdf');

  app.openFile('documents/report.pdf');

  assert.equal(ws.activeLeaf?.getViewType(), 'pdf');
  assert.deepEqual(ws.activeLeaf?.getViewData(), {
    path: 'documents/report.pdf',
  });
});

test('openFile reuses an unpinned file leaf but preserves pinned leaves', () => {
  const { ws, app } = makeApp();

  app.openFile('first.md');
  const reusable = ws.activeLeaf;
  app.openFile('second.md');
  assert.equal(ws.activeLeaf?.id, reusable?.id);
  assert.deepEqual(markdownPaths(ws), ['second.md']);

  ws.activeLeaf?.setPinned(true);
  app.openFile('third.md');
  assert.notEqual(ws.activeLeaf?.id, reusable?.id);
  assert.deepEqual(markdownPaths(ws), ['second.md', 'third.md']);
});

test('openFile prefers the longest registered compound extension', () => {
  const { ws, app } = makeApp();
  app.registerFileViewType('md', 'markdown');
  app.registerFileViewType('excalidraw.md', 'excalidraw');

  app.openFile('drawing.excalidraw.md');

  assert.equal(ws.activeLeaf?.getViewType(), 'excalidraw');
});

test('WorkspaceLeaf.openFile and Workspace.openFile use the same navigation flow', async () => {
  const { ws, app } = makeApp();
  app.registerFileViewType('png', 'image');
  const opened = [];
  ws.on('file-open', (path, openedLeaf) => opened.push([path, openedLeaf.id]));

  const leaf = ws.getLeaf('tab');
  await leaf.openFile('photo.png');
  assert.deepEqual(ws.getLeafById(leaf.id).view, {
    type: 'image',
    title: 'photo.png',
    state: { path: 'photo.png' },
  });

  const splitLeaf = await ws.openFile('note.md', 'split');
  assert.equal(ws.getLeafById(splitLeaf.id).view.type, 'markdown');
  assert.deepEqual(ws.getLeafById(splitLeaf.id).view.state, { path: 'note.md' });
  assert.deepEqual(opened, [
    ['photo.png', leaf.id],
    ['note.md', splitLeaf.id],
  ]);
});

test('renaming open files updates their leaves in place; deleting closes them', async () => {
  const vault = new TestOpfsVault({ 'a.md': 'A', 'b.md': 'B', 'dir/note.md': 'N' });
  const { ws, app } = makeApp(vault);
  app.openFile('a.md');
  const aLeaf = ws.listLeaves().find((leaf) => leaf.view.state?.path === 'a.md');
  await vault.rename('a.md', 'c.md');
  assert.deepEqual(markdownPaths(ws), ['c.md']);
  assert.equal(ws.listLeaves().find((leaf) => leaf.view.state?.path === 'c.md')?.id, aLeaf?.id);

  app.openFile('dir/note.md');
  await vault.rename('dir', 'renamed');
  assert.ok(ws.listLeaves().some((leaf) => leaf.view.state?.path === 'renamed/note.md'));

  app.openFile('b.md');
  await vault.remove('b.md');
  assert.ok(!ws.listLeaves().some((leaf) => leaf.view.state?.path === 'b.md'));
});
