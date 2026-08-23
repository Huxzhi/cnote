import { test } from 'node:test';
import assert from 'node:assert/strict';
import { App } from '../src/App.ts';
import { PluginManager } from '../src/plugins/plugins.ts';
import { MarkdownEditorPlugin } from '../src/plugins/core/editor/markdownEditor.ts';
import { TestOpfsVault } from './support/opfs.ts';
import { Workspace } from '../src/workspace/workspace.ts';
import { MetadataStore } from '../src/metadata/metadataCacheStore.ts';
import { MetadataIndexState } from '../src/metadata/index/MetadataIndexState.ts';

class MemoryStorage {
  store = new Map();
  getItem(key) { return this.store.has(key) ? this.store.get(key) : null; }
  setItem(key, value) { this.store.set(key, value); }
}

async function makeIndexedApp(seed) {
  const vault = new TestOpfsVault(seed);
  const app = new App(null, vault);
  await app.start({ workspace: new Workspace(new MemoryStorage()) });
  const manager = new PluginManager(app, new MemoryStorage(), [], [MarkdownEditorPlugin]);
  await manager.loadInitial();
  await app.metadataCache.rebuild();
  return { app, vault, manager };
}

class CountingOpfsVault extends TestOpfsVault {
  markdownReads = 0;

  async read(path) {
    if (path.endsWith('.md')) this.markdownReads++;
    return super.read(path);
  }
}

async function indexVault(vault) {
  const app = new App(null, vault);
  await app.start({ workspace: new Workspace(new MemoryStorage()) });
  const manager = new PluginManager(app, new MemoryStorage(), [], [MarkdownEditorPlugin]);
  await manager.loadInitial();
  await app.metadataCache.rebuild();
  return { app, manager };
}

test('metadata cache indexes markdown through the independent parser', async () => {
  const { app, vault } = await makeIndexedApp({
    'Note.md': '---\naliases:\n  - Alias\n---\n\n# H\n\n#tag [[Other#Part|Label]]\n- [ ] task',
    'Other.md': '# Other',
    'asset.png': 'binary',
    '.private/hidden.md': '---\ndated: 2026-07-10\n---',
    'node_modules/pkg/hidden.md': '# dependency',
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
  assert.equal(
    app.metadataCache.getFileCache('node_modules/pkg/hidden.md'),
    null,
  );
  await vault.write('node_modules/pkg/new.md', '# new dependency');
  await app.metadataCache.whenIdle();
  assert.equal(app.metadataCache.getFileCache('node_modules/pkg/new.md'), null);
});

test('unchanged metadata verification does not broadcast resolved again', async () => {
  const { app } = await makeIndexedApp({ 'A.md': '# A' });
  let resolved = 0;
  const unwatch = app.metadataCache.on('resolved', () => resolved++);

  await app.metadataCache.rebuild();

  unwatch();
  assert.equal(resolved, 0);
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
  await app.metadataCache.whenIdle();
  assert.deepEqual(app.metadataCache.getFileCache('A.md')?.aliases, ['A1']);
  assert.equal(app.metadataCache.getFileCache('A.md')?.links[0].target, 'B.md');

  await vault.remove('A.md');
  await app.metadataCache.whenIdle();
  assert.equal(app.metadataCache.getFileCache('A.md'), null);
  assert.equal(app.metadataCache.getFile('A.md'), null);
});

test('App close exports metadata for the next App instance', async () => {
  const vault = new CountingOpfsVault({
    'A.md': '#tag [[B]]',
    'B.md': '# B',
  });

  const first = await indexVault(vault);
  assert.equal(vault.markdownReads, 2);
  first.manager.disposeAll();
  await first.app.close();

  vault.markdownReads = 0;
  const second = await indexVault(vault);
  assert.equal(vault.markdownReads, 0);
  assert.ok(await vault.stat('.cnote/metadataCache/HEAD.json'));
  assert.equal(await vault.stat('.cnote/cache'), null);
  assert.deepEqual(second.app.metadataCache.getFileCache('A.md')?.tags, ['tag']);
  assert.equal(
    second.app.metadataCache.getResolvedLinks('A.md').get('B.md'),
    1,
  );
});

test('metadata cache reuses parsed markdown when only mtime changes', async () => {
  const vault = new CountingOpfsVault({ 'A.md': '# unchanged' });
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

test('runtime path bindings let metadata records deduplicate equal content', async () => {
  const content = '# shared\n\n#tag [[Target]]';
  const vault = new CountingOpfsVault({
    'A.md': content,
    'B.md': content,
    'Target.md': '# Target',
  });
  const { app } = await indexVault(vault);

  const firstFile = app.metadataCache.getFile('A.md');
  const secondFile = app.metadataCache.getFile('B.md');
  assert.ok(firstFile?.contentHash);
  assert.equal(secondFile?.contentHash, firstFile.contentHash);

  const first = app.metadataCache.getFileCache('A.md');
  const second = app.metadataCache.getFileCache('B.md');
  assert.ok(first);
  assert.ok(second);
  assert.notEqual(first, second);
  assert.equal(first.links, second.links);
  assert.equal(
    app.metadataCache.getContentMetadata(firstFile.contentHash)?.links,
    first.links,
  );

  assert.equal(await vault.stat('.cnote/cache'), null);
});

test('metadata cache reuses content metadata after a file rename', async () => {
  const { app, vault } = await makeIndexedApp({
    'Before.md': '#tag [[Target]]',
    'Target.md': '# Target',
  });
  const contentHash = app.metadataCache.getFile('Before.md')?.contentHash;
  assert.ok(contentHash);
  const metadata = app.metadataCache.getContentMetadata(contentHash);

  await vault.rename('Before.md', 'After.md');
  await app.metadataCache.whenIdle();

  assert.equal(app.metadataCache.getFileCache('Before.md'), null);
  assert.equal(
    app.metadataCache.getFile('After.md')?.contentHash,
    contentHash,
  );
  assert.equal(app.metadataCache.getContentMetadata(contentHash), metadata);
  assert.deepEqual(app.metadataCache.getFileCache('After.md')?.tags, ['tag']);
});

test('content metadata uses one runtime record per contentHash', async () => {
  const runtime = new MetadataIndexState({
    metadata: { validate: (_key, value): value is { contentHash: string, value: unknown } =>
      typeof value === 'object' && value !== null &&
      typeof value.contentHash === 'string' },
  });
  const store = new MetadataStore(runtime.collection('metadata'));
  const contents = [
    { contentHash: 'a'.repeat(64), value: 'first' },
    { contentHash: 'b'.repeat(64), value: 'second' },
  ];

  await store.save(contents);
  assert.deepEqual(
    await store.load(isSimpleContent),
    contents,
  );
  assert.equal(runtime.read('metadata').size, 2);

  await store.remove();
  assert.deepEqual(runtime.read('metadata'), new Map());
});

test('metadata store removes malformed runtime records', async () => {
  const runtime = new MetadataIndexState({
    metadata: { validate: (_key, value): value is { contentHash: string, value: unknown } =>
      typeof value === 'object' && value !== null &&
      typeof value.contentHash === 'string' },
  });
  runtime.replace('metadata', new Map([['a'.repeat(64), {
    contentHash: 'a'.repeat(64),
    value: 42,
  }]]));
  const store = new MetadataStore(runtime.collection('metadata'));

  assert.deepEqual(await store.load(isSimpleContent), []);
  assert.deepEqual(runtime.read('metadata'), new Map());
});

test('metadata cache garbage-collects unreferenced content hashes', async () => {
  const vault = new TestOpfsVault({ 'A.md': '# A' });
  const first = await indexVault(vault);
  const referencedHash = first.app.metadataCache.getFile('A.md')?.contentHash;
  assert.ok(referencedHash);

  const orphanPrefix = referencedHash.startsWith('ff') ? 'ee' : 'ff';
  const orphanHash = orphanPrefix + orphanPrefix[0].repeat(62);
  await first.app.metadataCache.mergeContentMetadata([{
    contentHash: orphanHash,
    frontmatter: {},
    aliases: [],
    links: [],
    tags: [],
    lists: [],
  }]);
  assert.ok(first.app.metadataCache.getContentMetadata(orphanHash));
  await first.app.metadataCache.rebuild();
  assert.equal(first.app.metadataCache.getContentMetadata(orphanHash), null);
  assert.ok(first.app.metadataCache.getContentMetadata(referencedHash));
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
  await app.metadataCache.whenIdle();
  assert.equal(app.metadataCache.getBacklinksForFile('B.md').sources.size, 0);

  await vault.write('Missing.md', '# now resolved');
  await app.metadataCache.whenIdle();
  assert.equal(
    app.metadataCache.getResolvedLinks('A.md').get('Missing.md'),
    1,
  );
  assert.equal(app.metadataCache.getUnresolvedLinks('Missing').size, 0);

  await vault.remove('Missing.md');
  await app.metadataCache.whenIdle();
  assert.deepEqual([...app.metadataCache.getUnresolvedLinks('Missing')], ['A.md']);
});

function isSimpleContent(value) {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof value.contentHash === 'string' &&
    /^[a-f0-9]{64}$/.test(value.contentHash) &&
    typeof value.value === 'string'
  );
}
