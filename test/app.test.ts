import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Workspace } from '../src/workspace/workspace.ts';
import { App } from '../src/App.ts';
import { VaultAppearance } from '../src/settings/vaultAppearance.ts';
import { readAppearance } from '../src/theme.ts';
import { VaultConfigStore } from '../src/vault/config.ts';
import { TestOpfsVault } from './support/opfs.ts';

class MemoryStorage {
  store = new Map();
  getItem(key) { return this.store.has(key) ? this.store.get(key) : null; }
  setItem(key, value) { this.store.set(key, value); }
}

async function makeApp(vault = new TestOpfsVault()) {
  const ws = new Workspace(new MemoryStorage());
  const app = new App(null, vault);
  await app.start({ workspace: ws });
  return { ws, app, vault };
}

test('Ctrl+S is global and safely handles a non-editable active View', async () => {
  const { app } = await makeApp();
  let workspaceSaves = 0;
  app.workspace.save = async () => {
    workspaceSaves += 1;
    return true;
  };
  const command = app.commands
    .listCommands()
    .find((candidate) => candidate.id === 'app:save-active-view');

  assert.equal(command?.name, '保存当前文件与工作区');
  assert.equal(typeof command?.callback, 'function');
  await command?.callback?.();
  assert.equal(workspaceSaves, 1);

  await app.close();
});

test('Ctrl+P command palette is registered as a core command', async () => {
  const { app } = await makeApp();
  const command = app.commands
    .listCommands()
    .find((candidate) => candidate.id === 'app:open-command-palette');

  assert.equal(command?.name, '打开命令面板');
  assert.deepEqual(command?.hotkeys, [{ modifiers: ['Mod'], key: 'p' }]);

  await app.close();
});

function markdownPaths(ws) {
  return ws
    .listLeaves()
    .filter((l) => l.view.type === 'markdown')
    .map((l) => l.view.state?.path);
}

test('App constructor defers service creation to start()', async () => {
  const adapter = new TestOpfsVault();
  const app = new App(null, adapter);

  assert.equal(app.adapter, adapter);
  assert.equal(app.vault, undefined);
  assert.equal(app.workspace, undefined);
  assert.equal(app.metadataCache, undefined);

  const workspace = new Workspace(new MemoryStorage());
  await app.start({ workspace });
  assert.equal(app.workspace, workspace);
  assert.equal(app.vault.adapter, adapter);
  assert.ok(app.metadataCache);
  await app.close();
});

test('a close requested during startup waits for services and prevents a second start', async () => {
  const app = new App(null, new TestOpfsVault());
  const workspace = new Workspace(new MemoryStorage());
  const starting = app.start({ workspace });
  const duplicate = app.start({ workspace });
  const closing = app.close();

  await assert.rejects(duplicate, /已经启动/);
  await starting;
  await closing;
  await assert.rejects(app.metadataCache.whenReady(), /已关闭/);
  await assert.rejects(app.start({ workspace }), /关闭/);
});

test('App start accepts only the local or OPFS storage condition', async () => {
  const app = new App(null, new TestOpfsVault());
  await app.start({
    workspace: new Workspace(new MemoryStorage()),
    condition: 'opfs',
  });
  assert.equal(app.startCondition, 'opfs');
  await app.close();
});

test('App is permanently bound to one Vault', async () => {
  const adapter = new TestOpfsVault();
  const { app, ws } = await makeApp(adapter);
  assert.equal(app.adapter, adapter);
  assert.equal(app.vault.adapter, adapter);
  assert.equal(app.workspace, ws);
  assert.ok(app.metadataCache);
  assert.ok(app.fileManager);
});

test('switching Vaults closes the old App and creates independent services', async () => {
  const first = await makeApp(new TestOpfsVault({ 'first.md': 'first' }));
  const firstVault = first.app.vault;
  const firstMetadata = first.app.metadataCache;
  await first.app.close();

  const second = await makeApp(new TestOpfsVault({ 'second.md': 'second' }));
  assert.notEqual(second.app, first.app);
  assert.notEqual(second.app.vault, firstVault);
  assert.notEqual(second.app.metadataCache, firstMetadata);
  assert.deepEqual([...first.vault.files], []);
  assert.deepEqual([...first.vault.watchers], []);
});

test('App delegates Vault switching to the bootstrap layer', async () => {
  const { app } = await makeApp();
  let requested = 0;
  app.on('vault-switch-request', () => { requested += 1; });
  app.requestVaultSwitch();
  app.requestVaultSwitch();
  assert.equal(requested, 2);
});

test('App exposes metadata cache export as a core ribbon action', async () => {
  const { ws } = await makeApp();

  const action = ws
    .getRibbonActions()
    .find((candidate) => candidate.id === 'export-metadata-cache');
  assert.equal(action?.title, '导出 Metadata Cache 到 .cnote');
  assert.equal(action?.position, 'bottom');
});

test('Vault appearance copies background images into .cnote and keeps them selectable', async () => {
  const { app } = await makeApp();
  const config = new VaultConfigStore(app.vault);
  await config.initialize();
  const appearance = new VaultAppearance(app.vault, config);
  await appearance.initialize();

  await appearance.importBackgroundImage(
    new File([new Uint8Array([1, 2, 3])], 'wall.png', { type: 'image/png' }),
  );
  await appearance.importBackgroundImage(
    new File([new Uint8Array([4, 5])], 'wall.png', { type: 'image/png' }),
  );

  assert.deepEqual(appearance.getBackgroundImages(), [
    { name: 'wall-2.png', path: '.cnote/backgrounds/wall-2.png' },
    { name: 'wall.png', path: '.cnote/backgrounds/wall.png' },
  ]);
  assert.deepEqual(
    [...await app.vault.readBinary('.cnote/backgrounds/wall.png')],
    [1, 2, 3],
  );
  assert.equal(
    readAppearance(config).backgroundImagePath,
    '.cnote/backgrounds/wall-2.png',
  );

  await appearance.selectBackgroundImage('.cnote/backgrounds/wall.png');
  assert.equal(
    readAppearance(config).backgroundImagePath,
    '.cnote/backgrounds/wall.png',
  );
  await appearance.selectBackgroundImage(null);
  assert.equal(readAppearance(config).backgroundImagePath, null);
  appearance.dispose();
  await app.close();
});

test('Workspace caches runtime leaves and exposes the owning App through them', async () => {
  const { ws, app } = await makeApp();
  const id = ws.createLeaf({ type: 'placeholder', title: 'runtime' });
  const first = ws.getOrCreateRuntimeLeaf(id);
  const second = ws.getOrCreateRuntimeLeaf(id);

  assert.equal(first, second);
  assert.equal(first?.app, app);
});

test('Workspace owns both file opening and singleton view opening', async () => {
  const { ws, app } = await makeApp();
  assert.equal('openFile' in app, false);
  assert.equal('openViewTab' in app, false);
  await ws.openFile('a.md');
  await ws.openFile('a.md');
  assert.deepEqual(markdownPaths(ws), ['a.md']);
  ws.openView('settings', '设置');
  ws.openView('settings', '设置');
  assert.equal(ws.listLeaves().filter((l) => l.view.type === 'settings').length, 1);
});

test('openFile focuses an existing file tab instead of honoring a duplicate target', async () => {
  const { ws } = await makeApp();
  const first = await ws.openFile('a.md', 'tab');
  await ws.openFile('b.md', 'tab');

  const reopened = await ws.openFile('a.md', { split: 'right' });

  assert.equal(reopened.id, first.id);
  assert.equal(ws.activeLeaf?.id, first.id);
  assert.deepEqual(markdownPaths(ws), ['a.md', 'b.md']);
});

test('openFile routes extensions without replacing a different file view type', async () => {
  const { ws } = await makeApp();
  const unregister = ws.registerFileViewType('png', 'image');

  ws.openFile('photo.png');
  ws.openFile('photo.png');
  ws.openFile('note.md');

  assert.equal(ws.listLeaves().filter((l) => l.view.type === 'image').length, 1);
  assert.deepEqual(markdownPaths(ws), ['note.md']);

  unregister();
  ws.openFile('other.png');
  assert.deepEqual(markdownPaths(ws), ['other.png']);
});

test('openFile routes PDF files to the registered native PDF view', async () => {
  const { ws } = await makeApp();
  ws.registerFileViewType('pdf', 'pdf');

  ws.openFile('documents/report.pdf');

  assert.equal(ws.activeLeaf?.getViewType(), 'pdf');
  assert.deepEqual(ws.activeLeaf?.getViewData(), {
    path: 'documents/report.pdf',
  });
});

test('openFile reuses an unpinned file leaf but preserves pinned leaves', async () => {
  const { ws } = await makeApp();

  ws.openFile('first.md');
  const reusable = ws.activeLeaf;
  ws.openFile('second.md');
  assert.equal(ws.activeLeaf?.id, reusable?.id);
  assert.deepEqual(markdownPaths(ws), ['second.md']);

  ws.activeLeaf?.setPinned(true);
  ws.openFile('third.md');
  assert.notEqual(ws.activeLeaf?.id, reusable?.id);
  assert.deepEqual(markdownPaths(ws), ['second.md', 'third.md']);
});

test('openFile prefers the longest registered compound extension', async () => {
  const { ws } = await makeApp();
  ws.registerFileViewType('md', 'markdown');
  ws.registerFileViewType('excalidraw.md', 'excalidraw');

  ws.openFile('drawing.excalidraw.md');

  assert.equal(ws.activeLeaf?.getViewType(), 'excalidraw');
});

test('WorkspaceLeaf.openFile and Workspace.openFile use the same navigation flow', async () => {
  const { ws } = await makeApp();
  ws.registerFileViewType('png', 'image');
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
  const { ws, app } = await makeApp(vault);
  await app.metadataCache.whenReady();
  ws.openFile('a.md');
  const aLeaf = ws.listLeaves().find((leaf) => leaf.view.state?.path === 'a.md');
  await vault.rename('a.md', 'c.md');
  assert.deepEqual(markdownPaths(ws), ['c.md']);
  assert.equal(ws.listLeaves().find((leaf) => leaf.view.state?.path === 'c.md')?.id, aLeaf?.id);

  ws.openFile('dir/note.md');
  await vault.rename('dir', 'renamed');
  assert.ok(ws.listLeaves().some((leaf) => leaf.view.state?.path === 'renamed/note.md'));

  ws.openFile('b.md');
  await vault.remove('b.md');
  assert.ok(!ws.listLeaves().some((leaf) => leaf.view.state?.path === 'b.md'));
  await app.close();
});

test('App.updateConfig normalizes values and notifies highlight subscribers', async () => {
  const { app } = await makeApp();
  let highlightChanges = 0;
  app.on('editor-highlight-change', () => { highlightChanges += 1; });

  const updated = app.updateConfig({
    paragraphIndentSize: 2,
    textHighlight: false,
    dateIgnoredFolders: [' /Templates/ ', 'Templates', ''],
    metadataCachePath: '../escape',
  });

  assert.equal(updated.paragraphIndentSize, 2);
  assert.equal(updated.textHighlight, false);
  assert.deepEqual(updated.dateIgnoredFolders, ['Templates']);
  assert.equal(updated.metadataCachePath, '.cnote/metadataCache');
  assert.equal(highlightChanges, 1);

  app.updateConfig({ textHighlight: false });
  assert.equal(highlightChanges, 1);
  await app.close();
});
