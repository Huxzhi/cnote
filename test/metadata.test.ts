import { test } from 'node:test';
import assert from 'node:assert/strict';
import { App } from '../src/App.ts';
import { PluginManager } from '../src/plugins/plugins.ts';
import { MarkdownEditorPlugin } from '../src/plugins/core/editor/markdownEditor.ts';
import { MemoryVault } from '../src/vault/vault.ts';
import { Workspace } from '../src/workspace/workspace.ts';

class MemoryStorage {
  store = new Map();
  getItem(key) { return this.store.has(key) ? this.store.get(key) : null; }
  setItem(key, value) { this.store.set(key, value); }
}

async function makeIndexedApp(seed) {
  const app = new App(new Workspace(new MemoryStorage()));
  const vault = new MemoryVault(seed);
  app.setVault(vault);
  const manager = new PluginManager(app, new MemoryStorage(), [], [MarkdownEditorPlugin]);
  await manager.loadInitial();
  await app.metadataCache.rebuild();
  return { app, vault, manager };
}

async function waitForAsyncEvent() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

test('metadata cache indexes markdown through the editor parser API', async () => {
  const { app } = await makeIndexedApp({
    'Note.md': '---\naliases:\n  - Alias\n---\n\n# H\n\n#tag [[Other#Part|Label]]\n- [ ] task',
    'Other.md': '# Other',
    'asset.png': 'binary',
    '.private/hidden.md': '---\ndated: 2026-07-10\n---',
  });

  const note = app.metadataCache.getFileCache('Note.md');
  assert.ok(note);
  assert.deepEqual(note.aliases, ['Alias']);
  assert.deepEqual(note.tags, ['tag']);
  assert.equal(note.links[0].target, 'Other.md');
  assert.equal(note.links[0].anchor, 'Part');
  assert.equal(note.lists.some((item) => item.task), true);
  assert.equal(app.metadataCache.getFile('asset.png')?.name, 'asset.png');
  assert.equal(app.metadataCache.getFileCache('.private/hidden.md'), null);
});

test('metadata cache resolves stems before lower-priority aliases', async () => {
  const { app } = await makeIndexedApp({
    'Daily.md': '# Daily',
    'AliasOwner.md': '---\naliases: [Daily]\n---\n',
    'OnlyAlias.md': '---\naliases: [Shortcut]\n---\n',
  });

  assert.deepEqual(app.metadataCache.resolveLink('Daily'), {
    kind: 'resolved',
    path: 'Daily.md',
    via: 'path',
  });
  assert.deepEqual(app.metadataCache.resolveLink('Shortcut'), {
    kind: 'resolved',
    path: 'OnlyAlias.md',
    via: 'alias',
  });
});

test('metadata cache updates after vault modify and delete events', async () => {
  const { app, vault } = await makeIndexedApp({ 'A.md': '#a' });

  assert.equal(app.metadataCache.getFileCache('A.md')?.aliases.length, 0);
  await vault.write('A.md', '---\naliases: [A1]\n---\n[[B]]');
  await waitForAsyncEvent();
  assert.deepEqual(app.metadataCache.getFileCache('A.md')?.aliases, ['A1']);
  assert.equal(app.metadataCache.getFileCache('A.md')?.links[0].target, 'B.md');

  await vault.remove('A.md');
  await waitForAsyncEvent();
  assert.equal(app.metadataCache.getFileCache('A.md'), null);
  assert.equal(app.metadataCache.getFile('A.md'), null);
});
