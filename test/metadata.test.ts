import { test } from 'node:test';
import assert from 'node:assert/strict';
import { App } from '../src/App.ts';
import { PluginManager } from '../src/plugins/plugins.ts';
import { MarkdownEditorPlugin } from '../src/plugins/core/editor/markdownEditor.ts';
import { MemoryVault } from '../src/vault/MemoryVault.ts';
import { Workspace } from '../src/workspace/workspace.ts';
import { VaultMetadataCacheStore } from '../src/metadata/metadataCacheStore.ts';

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

class CountingMemoryVault extends MemoryVault {
  markdownReads = 0;
  metadataWrites = 0;

  async read(path) {
    if (path.endsWith('.md')) this.markdownReads++;
    return super.read(path);
  }

  override async write(path, content) {
    if (path.startsWith('.cnote/cache/metadata/')) this.metadataWrites++;
    return super.write(path, content);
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
  await app.metadataCache.whenIdle();
  assert.deepEqual(app.metadataCache.getFileCache('A.md')?.aliases, ['A1']);
  assert.equal(app.metadataCache.getFileCache('A.md')?.links[0].target, 'B.md');

  await vault.remove('A.md');
  await app.metadataCache.whenIdle();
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
  const metadataWrites = vault.metadataWrites;
  first.manager.disposeAll();
  first.app.dispose();

  vault.markdownReads = 0;
  const second = await indexVault(vault);
  assert.equal(vault.markdownReads, 0);
  assert.equal(vault.metadataWrites, metadataWrites);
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

test('VaultIndex stores path bindings while metadata shards deduplicate equal content', async () => {
  const content = '# shared\n\n#tag [[Target]]';
  const vault = new CountingMemoryVault({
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

  const index = JSON.parse(
    await vault.read('.cnote/cache/vault-index.json'),
  );
  const firstEntry = index.entries.find((entry) => entry.path === 'A.md');
  const secondEntry = index.entries.find((entry) => entry.path === 'B.md');
  assert.equal(firstEntry.contentHash, secondEntry.contentHash);

  const shardEntries = await vault.list('.cnote/cache/metadata');
  const persistedContents = [];
  for (const entry of shardEntries) {
    const shard = JSON.parse(await vault.read(entry.path));
    persistedContents.push(...shard.contents);
  }
  assert.equal(persistedContents.length, 2);
  assert.equal(await vault.stat('.cnote/cache/metadata.json'), null);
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

test('invalid metadata shard is deleted and regenerated from source files', async () => {
  class TrackingVault extends CountingMemoryVault {
    removed = [];

    override async remove(path) {
      this.removed.push(path);
      return super.remove(path);
    }
  }

  const vault = new TrackingVault({
    'A.md': '# valid',
    '.cnote/cache/metadata/aa.json': JSON.stringify({
      contents: [{
        contentHash: 'a'.repeat(64),
        frontmatter: 'invalid',
      }],
    }),
  });

  const { app } = await indexVault(vault);
  assert.ok(vault.removed.includes('.cnote/cache/metadata/aa.json'));
  assert.deepEqual(app.metadataCache.getFileCache('A.md')?.tags, []);

  const index = JSON.parse(await vault.read('.cnote/cache/vault-index.json'));
  const contentHash = index.entries.find((entry) => entry.path === 'A.md')
    .contentHash;
  assert.match(contentHash, /^[a-f0-9]{64}$/);
  const regenerated = JSON.parse(await vault.read(
    `.cnote/cache/metadata/${contentHash.slice(0, 2)}.json`,
  ));
  assert.equal(regenerated.contents.length, 1);
  assert.equal(regenerated.contents[0].contentHash, contentHash);
});

test('content metadata uses deterministic two-character shards without a manifest', async () => {
  const vault = new MemoryVault();
  const store = new VaultMetadataCacheStore(vault);
  const contents = [
    { contentHash: 'a'.repeat(64), value: 'first' },
    { contentHash: 'b'.repeat(64), value: 'second' },
  ];

  await store.save(contents);
  assert.equal(await vault.stat('.cnote/cache/metadata.json'), null);
  assert.ok(await vault.stat('.cnote/cache/metadata/aa.json'));
  assert.ok(await vault.stat('.cnote/cache/metadata/bb.json'));
  assert.deepEqual(
    await store.load(isSimpleContent),
    contents,
  );

  await store.remove();
  assert.equal(await vault.stat('.cnote/cache/metadata'), null);
});

test('metadata cache store removes malformed shards instead of retaining them', async () => {
  const vault = new MemoryVault({
    '.cnote/cache/metadata/aa.json': '{invalid-json',
  });
  const store = new VaultMetadataCacheStore(vault);

  assert.deepEqual(await store.load(isSimpleContent), []);
  assert.equal(await vault.stat('.cnote/cache/metadata/aa.json'), null);
});

test('metadata cache store removes the obsolete metadata manifest', async () => {
  const vault = new MemoryVault({
    '.cnote/cache/metadata.json': JSON.stringify({
      files: [],
      contents: [],
    }),
  });
  const store = new VaultMetadataCacheStore(vault);

  assert.deepEqual(await store.load(isSimpleContent), []);
  assert.equal(await vault.stat('.cnote/cache/metadata.json'), null);
});

test('metadata cache runs startup GC after collecting VaultIndex hashes', async () => {
  const vault = new MemoryVault({ 'A.md': '# A' });
  const first = await indexVault(vault);
  const referencedHash = first.app.metadataCache.getFile('A.md')?.contentHash;
  assert.ok(referencedHash);

  const orphanPrefix = referencedHash.startsWith('ff') ? 'ee' : 'ff';
  const orphanHash = orphanPrefix + orphanPrefix[0].repeat(62);
  await vault.write(`.cnote/cache/metadata/${orphanPrefix}.json`, JSON.stringify({
    contents: [{
      contentHash: orphanHash,
      frontmatter: {},
      aliases: [],
      links: [],
      tags: [],
      lists: [],
    }],
  }));

  await indexVault(vault);
  assert.equal(
    await vault.stat(`.cnote/cache/metadata/${orphanPrefix}.json`),
    null,
  );
  assert.ok(await vault.stat(
    `.cnote/cache/metadata/${referencedHash.slice(0, 2)}.json`,
  ));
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
