import { test } from 'node:test';
import assert from 'node:assert/strict';
import { App } from '../src/App.ts';
import { PluginManager } from '../src/plugins/plugins.ts';
import { MarkdownEditorPlugin } from '../src/plugins/core/editor/markdownEditor.ts';
import { MemoryVault } from '../src/vault/MemoryVault.ts';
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

class CountingMemoryVault extends MemoryVault {
  markdownReads = 0;

  async read(path) {
    if (path.endsWith('.md')) this.markdownReads++;
    return super.read(path);
  }
}

async function indexVault(vault) {
  const app = new App(new Workspace(new MemoryStorage()));
  app.setVault(vault);
  const manager = new PluginManager(app, new MemoryStorage(), [], [MarkdownEditorPlugin]);
  await manager.loadInitial();
  await app.metadataCache.rebuild();
  return { app, manager };
}

test('metadata cache indexes markdown through the independent parser', async () => {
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
  assert.equal(note.lists.some((item) => item.kind === 'task'), true);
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

test('metadata cache restores parsed markdown from the vault cache', async () => {
  const vault = new CountingMemoryVault({
    'A.md': '#tag [[B]]',
    'B.md': '# B',
  });

  const first = await indexVault(vault);
  assert.equal(vault.markdownReads, 2);
  first.manager.disposeAll();
  first.app.dispose();

  vault.markdownReads = 0;
  const second = await indexVault(vault);
  assert.equal(vault.markdownReads, 0);
  assert.deepEqual(second.app.metadataCache.getFileCache('A.md')?.tags, ['tag']);
  assert.equal(
    second.app.metadataCache.getResolvedLinks('A.md').get('B.md'),
    1,
  );
});

test('metadata cache reuses parsed markdown when only mtime changes', async () => {
  const vault = new CountingMemoryVault({ 'A.md': '# unchanged' });
  const { app } = await indexVault(vault);
  const parsed = app.metadataCache.getFileCache('A.md');
  const originalHash = app.metadataCache.getFile('A.md')?.contentHash;

  await new Promise((resolve) => setTimeout(resolve, 2));
  const changed = new Promise((resolve) => {
    const off = app.metadataCache.on('changed', (path) => {
      if (path !== 'A.md') return;
      off();
      resolve();
    });
  });
  await vault.write('A.md', '# unchanged');
  await changed;

  assert.equal(vault.markdownReads, 2);
  assert.equal(app.metadataCache.getFileCache('A.md'), parsed);
  assert.equal(app.metadataCache.getFile('A.md')?.contentHash, originalHash);
});

test('metadata cache builds and incrementally updates backlinks', async () => {
  const { app, vault } = await makeIndexedApp({
    'A.md': '[[B]] and [[B|again]] and [[Missing]]',
    'B.md': '# B',
  });

  assert.equal(app.metadataCache.getResolvedLinks('A.md').get('B.md'), 2);
  assert.equal(
    app.metadataCache.getBacklinksForFile('B.md').sources.get('A.md')?.length,
    2,
  );
  assert.deepEqual([...app.metadataCache.getUnresolvedLinks('Missing')], ['A.md']);

  await vault.write('A.md', '[[Missing]]');
  await waitForAsyncEvent();
  assert.equal(app.metadataCache.getBacklinksForFile('B.md').sources.size, 0);

  await vault.write('Missing.md', '# now resolved');
  await waitForAsyncEvent();
  assert.equal(
    app.metadataCache.getResolvedLinks('A.md').get('Missing.md'),
    1,
  );
  assert.equal(app.metadataCache.getUnresolvedLinks('Missing').size, 0);

  await vault.remove('Missing.md');
  await waitForAsyncEvent();
  assert.deepEqual([...app.metadataCache.getUnresolvedLinks('Missing')], ['A.md']);
});
