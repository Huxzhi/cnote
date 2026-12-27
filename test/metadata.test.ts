import { test } from 'node:test';
import assert from 'node:assert/strict';
import { App } from '../src/App.ts';
import { Plugin, PluginManager } from '../src/plugins/plugins.ts';
import { Vault } from '../src/vault/vault.ts';
import { MetadataCache } from '../src/metadata/metadataCache.ts';
import { MarkdownEditorPlugin } from '../src/plugins/core/editor/markdownEditor.ts';
import { TestOpfsVault } from './support/opfs.ts';
import { Workspace } from '../src/workspace/workspace.ts';
import { parseMarkdown } from '../src/lib/cm6/parseMarkdown.ts';
import { parseFrontmatter } from '../src/metadata/parseFrontmatter.ts';

class MemoryStorage {
  store = new Map();
  getItem(key) { return this.store.has(key) ? this.store.get(key) : null; }
  setItem(key, value) { this.store.set(key, value); }
}

test('remote catalog files resolve links before download and update targets incrementally', async () => {
  const adapter = new TestOpfsVault({ 'Home.md': '[[Target]] [[folder/Target]] [[Nick]]' });
  let paths = ['folder/Target.md'];
  const reads: string[] = [];
  adapter.setRemoteSource({
    id: 'remote-links', readOnly: true,
    listFiles: async () => paths.map(path => ({ path, size: 0, revision: 'v1' })),
    readFile: async path => {
      reads.push(path);
      return new TextEncoder().encode('---\naliases: [Nick]\n---\n[[Home]]');
    },
  });
  const vault = new Vault(adapter);
  await vault.initialize();
  await vault.refreshFileTree();
  const cache = await MetadataCache.create(vault);
  try {
    await cache.rebuild();
    assert.equal(cache.resolveLink('Target').kind, 'resolved');
    assert.deepEqual(cache.resolveLink('folder/Target'), { kind: 'resolved', path: 'folder/Target.md', via: 'path' });
    assert.equal(cache.resolveLink('Nick').kind, 'missing');
    assert.equal(cache.getBacklinksForFile('folder/Target.md').sources.get('Home.md')?.length, 2);
    assert.deepEqual(reads, []);
    paths = ['folder/Target.md', 'other/Target.md'];
    await vault.refreshFileTree();
    await cache.whenSettled();
    assert.equal(cache.resolveLink('Target').kind, 'ambiguous');
    paths = ['folder/Target.md'];
    await vault.refreshFileTree();
    await cache.whenSettled();
    assert.equal(cache.resolveLink('Target').kind, 'resolved');
    assert.deepEqual(reads, []);
    await vault.read('folder/Target.md');
    await cache.whenSettled();
    assert.equal(cache.resolveLink('Nick').kind, 'resolved');
    assert.deepEqual(reads, ['folder/Target.md']);
  } finally { cache.dispose(); vault.dispose(); }
});

test('link resolution yields, deduplicates affected sources and reports settled progress', async () => {
  const seed = Object.fromEntries(Array.from({length:150}, (_, index)=>[
    `Source${index}.md`, '[[Target]] [[Nick]]',
  ]));
  const vault = new Vault(new TestOpfsVault(seed));
  await vault.initialize();
  const cache = await MetadataCache.create(vault);
  await cache.rebuild();
  assert.equal(cache.getIndexingStatus().phase,'idle');
  let yields = 0;
  const timer = setInterval(()=>{
    const status = cache.getIndexingStatus();
    if (status.phase==='resolving' && status.pendingLinkSources > 0) yields++;
  },0);
  const counts = new Map<string,number>();
  cache.on('resolve',path=>counts.set(path,(counts.get(path) ?? 0)+1));
  let completed = 0;
  cache.on('resolved',()=>{
    assert.equal(cache.getIndexingStatus().pendingLinkSources,0);
    assert.equal(cache.getIndexingStatus().phase,'idle');
    completed++;
  });
  try {
    await vault.write('Target.md','---\naliases: [Nick]\n---\n');
    await cache.whenSettled();
    assert.ok(yields > 0,'browser timers should run while links are processed');
    assert.equal(completed,1);
    assert.equal(counts.size,151);
    assert.ok([...counts.values()].every(count=>count===1));
    assert.equal(cache.getBacklinksForFile('Target.md').sources.size,150);
    assert.equal(cache.getIndexingStatus().pendingUpdates,0);
  } finally { clearInterval(timer); cache.dispose(); vault.dispose(); }
});

test('one large source yields during link resolution and disposal cancels publication', async () => {
  const vault = new Vault(new TestOpfsVault({'Large.md':'[[Missing]] '.repeat(2048)}));
  await vault.initialize();
  const cache = await MetadataCache.create(vault);
  let resolved = 0;
  cache.on('resolved',()=>resolved++);
  const timer = setInterval(()=>{
    if (cache.getIndexingStatus().phase==='resolving') cache.dispose();
  },0);
  try {
    await cache.rebuild();
    assert.equal(cache.getIndexingStatus().phase,'disposed');
    assert.equal(cache.getIndexingStatus().pendingLinkSources,0);
    assert.equal(resolved,0);
  } finally { clearInterval(timer); cache.dispose(); vault.dispose(); }
});

test('initialized gates plugin data until the complete first index is published', async () => {
  const vault = new Vault(new TestOpfsVault({'A.md':'#alpha [[B]]','B.md':'#beta'}));
  await vault.initialize();
  const cache = await MetadataCache.create(vault);
  class Reader extends Plugin {
    static manifest = {id:'reader',name:'Reader',description:'',permissions:['metadata.read']};
    onload() {}
  }
  const plugin = new Reader({metadataCache:cache} as App);
  const context = plugin.context;
  assert.equal(cache.initialized,false);
  assert.equal(context.metadata.initialized,false);
  assert.throws(()=>context.metadata.getTags(),/尚未初始化/);
  let changes = 0, publications = 0;
  context.metadata.onChanged(()=>changes++);
  context.metadata.onResolved(()=>{
    assert.equal(context.metadata.initialized,true);
    assert.deepEqual(context.metadata.getTags(),['alpha','beta']);
    publications++;
  });
  let ready = false;
  let scans = 0;
  const rebuild = cache.rebuild.bind(cache);
  cache.rebuild = options => { scans++; return rebuild(options); };
  const waiting = cache.whenReady().then(()=>{ ready = true; });
  await Promise.resolve();
  assert.equal(ready,false);
  assert.equal(cache.initialized,false);
  assert.equal(scans,0);
  await cache.rebuild();
  await waiting;
  assert.equal(scans,1);
  assert.equal(cache.initialized,true);
  assert.equal(changes,0);
  assert.equal(publications,1);
  await cache.rebuild();
  assert.equal(publications,1);
  plugin.unload();
  cache.dispose();
  assert.equal(cache.initialized,false);
  vault.dispose();
});

test('pending readiness rejects on disposal or cancellation and permits an explicit retry', async () => {
  const vault = new Vault(new TestOpfsVault());
  await vault.initialize();
  const cache = await MetadataCache.create(vault);
  const cancelled = assert.rejects(cache.whenReady(), /已取消/);
  cache.cancelRebuild();
  await cancelled;
  await assert.rejects(cache.whenReady(), /已取消/);
  await cache.rebuild();
  await cache.whenReady();
  cache.dispose();
  const another = await MetadataCache.create(vault);
  const closed = assert.rejects(another.whenReady(), /已关闭/);
  another.dispose();
  await closed;
  vault.dispose();
});

test('metadata events separate parsing, per-file resolution and settled batches', async () => {
  const { app, vault } = await makeMetadataApp({'A.md':'[[B]]', 'B.md':'before'});
  await app.metadataCache.whenReady();
  const cache = app.metadataCache;
  const events: string[] = [];
  const off = [
    cache.on('changed', path => events.push(`changed:${path}`)),
    cache.on('resolve', path => {
      assert.ok(cache.get(path));
      events.push(`resolve:${path}`);
    }),
    cache.on('resolved', () => events.push('resolved')),
  ];
  await vault.write('A.md','[[B]] [[Missing]]');
  await cache.whenSettled();
  assert.deepEqual(events,['changed:A.md','resolve:A.md','resolved']);
  events.length = 0;
  await vault.write('A.md','[[B]] changed');
  await vault.write('B.md','[[A]] changed');
  await cache.whenSettled();
  assert.equal(events.at(-1),'resolved');
  events.length = 0;
  await vault.write('A.md','batch [[B]]');
  await vault.write('B.md','batch [[A]]');
  await cache.rebuild();
  await cache.whenSettled();
  for (const path of ['A.md','B.md'])
    assert.ok(events.indexOf(`changed:${path}`) < events.indexOf(`resolve:${path}`));
  assert.equal(events.at(-1),'resolved');
  assert.equal(events.filter(event=>event==='resolved').length,1);
  events.length = 0;
  await cache.whenReady();
  await cache.rebuild();
  await cache.whenSettled();
  assert.deepEqual(events,[]);
  off.forEach(dispose=>dispose());
  await app.close();
});

test('whenReady initializes an empty vault and settles only once', async () => {
  const app = new App(null,new TestOpfsVault());
  await app.start({workspace:new Workspace(new MemoryStorage())});
  let settled = 0;
  app.metadataCache.on('resolved',()=>settled++);
  await Promise.all([app.metadataCache.whenReady(),app.metadataCache.whenReady()]);
  const first = settled;
  assert.ok(first <= 1);
  await app.metadataCache.whenReady();
  assert.equal(settled,first);
  await app.close();
  await assert.rejects(app.metadataCache.whenReady(),/已关闭/);
});

test('link indexes resolve only affected sources and preserve ambiguity transitions', async () => {
  const { app } = await makeMetadataApp({
    'Source.md': '[[Future]] [[Future]] [[Other]]',
    'Unrelated.md': '[[Other]]',
    'Other.md': 'target',
  });
  const cache = app.metadataCache;
  const resolve = cache.resolveLink.bind(cache);
  const calls: string[] = [];
  cache.resolveLink = target => { calls.push(target); return resolve(target); };
  assert.equal(cache.getOutgoingLinks('Source.md').unresolved.length, 2);
  await app.vault.mkdir('nested');
  await app.vault.mkdir('second');
  await app.vault.write('nested/Future.md', 'new target');
  await cache.rebuild();
  assert.equal(calls.length, 3); // Source only; Unrelated is not visited.
  assert.equal(cache.getOutgoingLinks('Source.md').unresolved.length, 0);
  assert.equal(cache.getBacklinksForFile('nested/Future.md').sources.get('Source.md')?.length, 2);
  calls.length = 0;
  await app.vault.write('nested/Future.md', 'changed body');
  await cache.rebuild();
  assert.equal(calls.length, 0); // Unchanged identity does not invalidate incoming links.
  await app.vault.write('second/Future.md', 'duplicate name');
  await cache.rebuild();
  assert.equal(cache.getOutgoingLinks('Source.md').unresolved[0].resolution.kind, 'ambiguous');
  assert.equal(cache.getBacklinksForFile('nested/Future.md').sources.size, 0);
  await app.vault.remove('second/Future.md');
  await cache.rebuild();
  assert.equal(cache.getOutgoingLinks('Source.md').resolved.length, 3);
  await app.vault.write('nested/Future.md', '---\naliases: [Nick]\n---\n');
  await app.vault.write('Alias.md', '[[Nick]]');
  await cache.rebuild();
  assert.equal(cache.getOutgoingLinks('Alias.md').resolved.length, 1);
  await app.vault.write('nested/Future.md', 'alias removed');
  await cache.rebuild();
  assert.equal(cache.getOutgoingLinks('Alias.md').unresolved.length, 1);
  await app.close();
});

test('batch metadata scan resolves changed outgoing links once', async () => {
  const app = new App(null, new TestOpfsVault({
    'A.md': '[[B]] [[Missing]]', 'B.md': '[[C]]', 'C.md': 'target',
  }));
  await app.start({ workspace: new Workspace(new MemoryStorage()) });
  const cache = app.metadataCache;
  const resolve = cache.resolveLink.bind(cache);
  let calls = 0;
  cache.resolveLink = target => { calls++; return resolve(target); };
  await cache.rebuild();
  // Startup may already have performed the cold pass. Explicitly changing all
  // sources still exercises the same batch path without timing assumptions.
  await app.vault.adapter.write('A.md', '[[B]] [[Missing]]\nchanged');
  await app.vault.adapter.write('B.md', '[[C]]\nchanged');
  calls = 0;
  await cache.rebuild();
  assert.equal(calls, 3);
  assert.equal(cache.getOutgoingLinks('A.md').resolved.length, 1);
  assert.equal(cache.getOutgoingLinks('A.md').unresolved.length, 1);
  await app.close();
});

test('frontmatter suggestions index scalars and array items and discard deleted values', async () => {
  const { app } = await makeMetadataApp({
    'A.md': '---\nstatus: active\ntags: [alpha, beta]\ncount: 2\nempty:\n---\n',
    'B.md': '---\nstatus: active\n---\n- [ ] task [project:: separate]',
  });
  assert.ok(app.metadataCache.getFrontmatterKeys().includes('empty'));
  assert.deepEqual(app.metadataCache.getFrontmatterValues('status'), ['active']);
  assert.deepEqual(app.metadataCache.getFrontmatterValues('tags'), ['alpha', 'beta']);
  assert.deepEqual(app.metadataCache.getFrontmatterValues('count'), ['2']);
  assert.equal(app.metadataCache.getFrontmatterKeys().includes('project'), false);
  await app.vault.remove('A.md');
  await app.metadataCache.rebuild();
  assert.deepEqual(app.metadataCache.getFrontmatterValues('tags'), []);
  assert.deepEqual(app.metadataCache.getFrontmatterValues('status'), ['active']);
  await app.close();
});

async function makeMetadataApp(seed) {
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

async function loadMetadataCache(vault) {
  const app = new App(null, vault);
  await app.start({ workspace: new Workspace(new MemoryStorage()) });
  const manager = new PluginManager(app, new MemoryStorage(), [], [MarkdownEditorPlugin]);
  await manager.loadInitial();
  await app.metadataCache.rebuild();
  return { app, manager };
}

test('metadata cache parses markdown through the independent parser', async () => {
  const { app, vault } = await makeMetadataApp({
    'Note.md': '---\naliases:\n  - Alias\n---\n\n# H\n\n#tag [[Other#Part|Label]]\n- [ ] task',
    'Other.md': '# Other',
    'asset.png': 'binary',
    '.private/hidden.md': '---\ndated: 2026-07-10\n---',
    'node_modules/pkg/hidden.md': '# dependency',
  });

  const note = app.metadataCache.get('Note.md');
  assert.ok(note);
  assert.deepEqual(note.aliases, ['Alias']);
  assert.deepEqual(note.tags, ['tag']);
  assert.equal(note.links[0].target, 'Other.md');
  assert.equal(note.links[0].anchor, 'Part');
  assert.equal(note.lists.some((item) => item.kind === 'task'), true);
  assert.equal(app.metadataCache.getFile('asset.png')?.name, 'asset.png');
  assert.equal(app.metadataCache.get('.private/hidden.md'), null);
  assert.equal(
    app.metadataCache.get('node_modules/pkg/hidden.md'),
    null,
  );
  await vault.write('node_modules/pkg/new.md', '# new dependency');
  await app.metadataCache.whenSettled();
  assert.equal(app.metadataCache.get('node_modules/pkg/new.md'), null);
});

test('only inline tags create contextual tag references', async () => {
  const { app } = await makeMetadataApp({
    'frontmatter.md': '---\ntags: [topic]\n---\n\n# Note',
    'inline.md': 'before\n#topic\nafter',
    'nested.md': '#topic/child',
  });

  assert.deepEqual(
    app.metadataCache.get('frontmatter.md')?.tagReferences,
    [],
  );
  assert.equal(
    app.metadataCache.get('inline.md')?.tagReferences[0]?.context.line,
    '#topic',
  );
  assert.deepEqual(app.metadataCache.getTags(), ['topic', 'topic/child']);
});

test('metadata cache derives a content-addressed list property index', async () => {
  const shared =
    '- [ ] 跟进 [area:: 中日班级管理] [project:: [[回国日期统计]]]';
  const { app, vault } = await makeMetadataApp({
    'A.md': shared,
    'B.md': '- [ ] 复核 [Area:: 教学管理] [project:: 课程准备]',
    'C.md': shared,
  });

  assert.deepEqual(app.metadataCache.getPropertyKeys(), ['area', 'project']);
  assert.deepEqual(app.metadataCache.getPropertyValues('area'), [
    '教学管理',
    '中日班级管理',
  ]);
  assert.deepEqual(app.metadataCache.getPropertyValues('PROJECT'), [
    '[[回国日期统计]]',
    '课程准备',
  ]);
  assert.equal(
    app.metadataCache.getPropertyContentHashes('area', '中日班级管理')
      .length,
    1,
  );
  assert.deepEqual(
    app.metadataCache.getPropertyPaths('area', '中日班级管理'),
    ['A.md', 'C.md'],
  );

  await vault.write('A.md', '- [ ] 跟进 [area:: 学生管理]');
  await app.metadataCache.whenSettled();
  assert.deepEqual(
    app.metadataCache.getPropertyPaths('area', '中日班级管理'),
    ['C.md'],
  );
  assert.deepEqual(app.metadataCache.getPropertyPaths('area', '学生管理'), [
    'A.md',
  ]);
});

test('an opened text snapshot corrects stale metadata without rereading', async () => {
  const vault = new CountingOpfsVault({ 'Note.md': '#old' });
  const { app } = await loadMetadataCache(vault);
  const handle = vault.testRoot.children.get('Note.md');
  assert.ok(handle && handle.kind === 'file');
  handle.bytes = new TextEncoder().encode(
    '#new\n\n- [ ] 跟进 [area:: 学生管理]',
  );
  handle.modified++;
  vault.markdownReads = 0;

  const snapshot = await app.vault.readTextSnapshot('Note.md');
  await app.metadataCache.acceptFileContent(
    'Note.md',
    snapshot.content,
    snapshot.contentHash,
  );

  assert.equal(vault.markdownReads, 1);
  assert.deepEqual(app.metadataCache.get('Note.md')?.tags, ['new']);
  assert.deepEqual(app.metadataCache.getPropertyValues('area'), ['学生管理']);
});

test('an opened file metadata update runs before a queued full scan', async () => {
  const seed: Record<string, string> = { 'Foreground.md': '#old' };
  for (let index = 0; index < 200; index++)
    seed[`background/${String(index).padStart(3, '0')}.md`] = `# ${index}`;
  const vault = new CountingOpfsVault(seed);
  const { app } = await loadMetadataCache(vault);
  const handle = vault.testRoot.children.get('Foreground.md');
  assert.ok(handle && handle.kind === 'file');
  handle.bytes = new TextEncoder().encode('#foreground');
  handle.modified++;
  await app.vault.rebuild();
  const snapshot = await app.vault.readTextSnapshot('Foreground.md');

  let rebuildFinished = false;
  const rebuild = app.metadataCache.rebuild().then(() => {
    rebuildFinished = true;
  });
  await app.metadataCache.acceptFileContent(
    'Foreground.md',
    snapshot.content,
    snapshot.contentHash,
  );

  assert.equal(rebuildFinished, false);
  assert.deepEqual(app.metadataCache.get('Foreground.md')?.tags, [
    'foreground',
  ]);
  await rebuild;
});

test('editor saves hand parsed metadata to the modify event without rereading Markdown', async () => {
  const vault = new CountingOpfsVault({
    'Note.md': '# Before',
    'Target.md': '# Target',
  });
  const { app } = await loadMetadataCache(vault);
  const content = [
    '---',
    'aliases: [Editor alias]',
    '---',
    '',
    '#tag [[Target]]',
    '- [ ] task',
  ].join('\n');
  const parsed = parseMarkdown(content);
  vault.markdownReads = 0;

  await app.metadataCache.writeEditorFile('Note.md', content, {
    frontmatter: parseFrontmatter(content).frontmatter,
    links: parsed.outLinks,
    tags: parsed.inlineTags,
    tagReferences: parsed.tagReferences,
    lists: parsed.lists,
  });

  assert.equal(vault.markdownReads, 0);
  assert.deepEqual(app.metadataCache.get('Note.md')?.aliases, ['Editor alias']);
  assert.deepEqual(app.metadataCache.get('Note.md')?.tags, ['tag']);
  assert.equal(
    app.metadataCache.get('Note.md')?.tagReferences[0]?.context.line,
    '#tag [[Target]]',
  );
  assert.equal(app.metadataCache.getResolvedLinks('Note.md').get('Target.md'), 1);
  assert.equal(app.metadataCache.get('Note.md')?.lists[0]?.kind, 'task');
});

test('unchanged metadata verification does not broadcast resolved again', async () => {
  const { app } = await makeMetadataApp({ 'A.md': '# A' });
  let resolved = 0;
  const unwatch = app.metadataCache.on('resolved', () => resolved++);

  await app.metadataCache.rebuild();

  unwatch();
  assert.equal(resolved, 0);
});

test('metadata cache resolves stems before lower-priority aliases', async () => {
  const { app } = await makeMetadataApp({
    'Daily.md': '# Daily',
    'boards/Daily.canvas': '{}',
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
  assert.deepEqual(app.metadataCache.resolveLink('boards/Daily.canvas'), {
    kind: 'resolved',
    path: 'boards/Daily.canvas',
    via: 'path',
  });
});

test('metadata cache updates after vault modify and delete events', async () => {
  const { app, vault } = await makeMetadataApp({ 'A.md': '#a' });

  assert.equal(app.metadataCache.get('A.md')?.aliases.length, 0);
  await vault.write('A.md', '---\naliases: [A1]\n---\n[[B]]');
  await app.metadataCache.whenSettled();
  assert.deepEqual(app.metadataCache.get('A.md')?.aliases, ['A1']);
  assert.equal(app.metadataCache.get('A.md')?.links[0].target, 'B.md');

  await vault.remove('A.md');
  await app.metadataCache.whenSettled();
  assert.equal(app.metadataCache.get('A.md'), null);
  assert.equal(app.metadataCache.getFile('A.md'), null);
});

test('App close exports metadata for the next App instance', async () => {
  const vault = new CountingOpfsVault({
    'A.md': '#tag [[B]]',
    'B.md': '# B',
  });

  const first = await loadMetadataCache(vault);
  assert.equal(vault.markdownReads, 2);
  await first.manager.disposeAll();
  await first.app.close();

  vault.markdownReads = 0;
  const second = await loadMetadataCache(vault);
  assert.equal(vault.markdownReads, 0);
  assert.ok(await vault.stat('.cnote/metadataCache/HEAD.json'));
  assert.equal(await vault.stat('.cnote/cache'), null);
  assert.deepEqual(second.app.metadataCache.get('A.md')?.tags, ['tag']);
  assert.equal(
    second.app.metadataCache.getResolvedLinks('A.md').get('B.md'),
    1,
  );
});

test('metadata cache reuses parsed markdown when only mtime changes', async () => {
  const vault = new CountingOpfsVault({ 'A.md': '# unchanged' });
  const { app } = await loadMetadataCache(vault);
  const parsed = app.metadataCache.get('A.md');
  const originalRevision = app.metadataCache.getRevision('A.md');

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
  assert.equal(app.metadataCache.get('A.md'), parsed);
  assert.equal(app.metadataCache.getRevision('A.md'), originalRevision);
});

test('path metadata hides content identity while equal content is deduplicated', async () => {
  const content = '# shared\n\n#tag [[Target]]';
  const vault = new CountingOpfsVault({
    'A.md': content,
    'B.md': content,
    'Target.md': '# Target',
  });
  const { app } = await loadMetadataCache(vault);

  const first = app.metadataCache.get('A.md');
  const second = app.metadataCache.get('B.md');
  assert.ok(first);
  assert.ok(second);
  assert.notEqual(first, second);
  assert.equal(first.links, second.links);
  assert.equal('contentHash' in first, false);
  assert.equal('contentHash' in second, false);
  assert.equal(app.metadataCache.has('A.md'), true);
  assert.equal(app.metadataCache.has('Missing.md'), false);
  assert.equal(
    app.metadataCache.entries().find(([path]) => path === 'A.md')?.[1],
    first,
  );
  assert.equal(app.metadataCache.values().includes(first), true);
  const publicFile = app.metadataCache.getFile('A.md');
  assert.ok(publicFile);
  assert.equal('contentHash' in publicFile, false);
  assert.equal(typeof app.metadataCache.getRevision('A.md'), 'number');

  assert.equal(await vault.stat('.cnote/cache'), null);
});

test('metadata cache reuses content metadata after a file rename', async () => {
  const { app, vault } = await makeMetadataApp({
    'Before.md': '#tag [[Target]]',
    'Target.md': '# Target',
  });
  const metadata = app.metadataCache.get('Before.md');

  await vault.rename('Before.md', 'After.md');
  await app.metadataCache.whenSettled();

  assert.equal(app.metadataCache.get('Before.md'), null);
  assert.equal(app.metadataCache.get('After.md')?.links, metadata?.links);
  assert.deepEqual(app.metadataCache.get('After.md')?.tags, ['tag']);
});

test('metadata cache builds and incrementally updates backlinks', async () => {
  const { app, vault } = await makeMetadataApp({
    'A.md': 'before\n[[B]] and [[B|again]] and [[Missing]]\nafter',
    'B.md': '# B',
  });

  assert.equal(app.metadataCache.getResolvedLinks('A.md').get('B.md'), 2);
  assert.equal(
    app.metadataCache.getBacklinksForFile('B.md').sources.get('A.md')?.length,
    2,
  );
  assert.deepEqual(
    app.metadataCache.getBacklinksForFile('B.md').sources.get('A.md')?.[0]
      .context,
    {
      before: 'before',
      line: '[[B]] and [[B|again]] and [[Missing]]',
      after: 'after',
    },
  );
  assert.deepEqual([...app.metadataCache.getUnresolvedLinks('Missing')], ['A.md']);

  await vault.write('A.md', '[[Missing]]');
  await app.metadataCache.whenSettled();
  assert.equal(app.metadataCache.getBacklinksForFile('B.md').sources.size, 0);

  await vault.write('Missing.md', '# now resolved');
  await app.metadataCache.whenSettled();
  assert.equal(
    app.metadataCache.getResolvedLinks('A.md').get('Missing.md'),
    1,
  );
  assert.equal(app.metadataCache.getUnresolvedLinks('Missing').size, 0);

  await vault.remove('Missing.md');
  await app.metadataCache.whenSettled();
  assert.deepEqual([...app.metadataCache.getUnresolvedLinks('Missing')], ['A.md']);
});
