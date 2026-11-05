import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FileManager } from '../src/fileManager.ts'
import { TestOpfsVault } from './support/opfs.ts'
import { Vault } from '../src/vault/vault.ts'
import { Workspace } from '../src/workspace/workspace.ts'
import { MetadataCache } from '../src/metadata/metadataCache.ts'

test('rename rewrites indexed backlinks and self-links while preserving anchors, aliases and code', async () => {
  const vault = new Vault(new TestOpfsVault({
    'notes/Old.md': '[[Old#Self]]',
    'Ref.md': '[[Old]] [[notes/Old.md#Heading|Label]] [[Old#^block]] `[[Old]]`\n```\n[[Old]]\n```',
    'Other.md': '[[Missing]]',
  }))
  await vault.initialize()
  const cache = await MetadataCache.create(vault)
  const manager = new FileManager(new Workspace(new MemoryStorage()), () => true, undefined, () => 'absolute')
  manager.setVault(vault, cache)
  try {
    await cache.rebuild()
    await manager.renameEntry({ kind: 'file', name: 'Old.md', path: 'notes/Old.md' }, 'notes/New.md')
    assert.equal(await vault.read('notes/New.md'), '[[notes/New#Self]]')
    assert.equal(await vault.read('Ref.md'), '[[notes/New]] [[notes/New.md#Heading|Label]] [[notes/New#^block]] `[[Old]]`\n```\n[[Old]]\n```')
    assert.equal(await vault.read('Other.md'), '[[Missing]]')
    assert.ok(cache.getBacklinksForFile('notes/New.md').sources.has('Ref.md'))
    await manager.renameEntry({ kind: 'folder', name: 'notes', path: 'notes' }, 'archive')
    assert.equal(await vault.read('archive/New.md'), '[[archive/New#Self]]')
    assert.match(await vault.read('Ref.md'), /\[\[archive\/New\.md#Heading\|Label\]\]/)
  } finally { manager.dispose(); cache.dispose(); vault.dispose() }
})

class MemoryStorage {
  private readonly values = new Map<string, string>()

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

test('default short links shorten unique names and fall back to full vault paths for duplicates', async () => {
  for (const duplicate of [false, true]) {
    const vault = new Vault(new TestOpfsVault({
      'notes/Old.md': '', 'Ref.md': '[[notes/Old#Heading|Label]] [[notes/Old]]',
      ...(duplicate ? { 'other/New.md': '' } : {}),
    }))
    await vault.initialize()
    const cache = await MetadataCache.create(vault)
    const manager = new FileManager(new Workspace(new MemoryStorage()))
    manager.setVault(vault, cache)
    try {
      await cache.rebuild()
      await manager.renameEntry({ kind: 'file', name: 'Old.md', path: 'notes/Old.md' }, 'notes/New.md')
      const target = duplicate ? 'notes/New' : 'New'
      assert.equal(await vault.read('Ref.md'), `[[${target}#Heading|Label]] [[${target}]]`)
      assert.ok(cache.getBacklinksForFile('notes/New.md').sources.has('Ref.md'))
    } finally { manager.dispose(); cache.dispose(); vault.dispose() }
  }
})

test('relative links resolve, track renames, and preserve outgoing targets when a source moves', async () => {
  const vault = new Vault(new TestOpfsVault({
    'notes/Old.md': '', 'notes/Sibling.md': '[[./Old]]',
    'refs/Ref.md': '[[../notes/Old#Heading|Label]]', 'archive/.keep': '',
  }))
  await vault.initialize()
  const cache = await MetadataCache.create(vault)
  const manager = new FileManager(new Workspace(new MemoryStorage()), () => true, undefined, () => 'relative')
  manager.setVault(vault, cache)
  try {
    await cache.rebuild()
    assert.equal(cache.resolveLink('../notes/Old', 'refs/Ref.md').kind, 'resolved')
    await manager.renameEntry({ kind: 'file', name: 'Old.md', path: 'notes/Old.md' }, 'notes/New.md')
    assert.equal(await vault.read('notes/Sibling.md'), '[[./New]]')
    assert.equal(await vault.read('refs/Ref.md'), '[[../notes/New#Heading|Label]]')
    await manager.renameEntry({ kind: 'file', name: 'Ref.md', path: 'refs/Ref.md' }, 'Ref.md')
    assert.equal(await vault.read('Ref.md'), '[[./notes/New#Heading|Label]]')
    await manager.renameEntry({ kind: 'folder', name: 'notes', path: 'notes' }, 'archive/notes')
    assert.equal(await vault.read('archive/notes/Sibling.md'), '[[./New]]')
    assert.equal(await vault.read('Ref.md'), '[[./archive/notes/New#Heading|Label]]')
    assert.ok(cache.getBacklinksForFile('archive/notes/New.md').sources.has('Ref.md'))
    await vault.write('Ref.md', '[[./Future]]')
    await cache.whenSettled()
    await vault.write('Future.md', '')
    await cache.whenSettled()
    assert.ok(cache.getBacklinksForFile('Future.md').sources.has('Ref.md'))
  } finally { manager.dispose(); cache.dispose(); vault.dispose() }
})

test('disabled automatic updates ask only for existing backlinks and honor all choices', async () => {
  for (const choice of [true, false, null]) {
    const vault = new Vault(new TestOpfsVault({ 'Old.md': '', 'Ref.md': '[[Old]] [[Old#heading]]', 'Unused.md': '' }))
    await vault.initialize()
    const cache = await MetadataCache.create(vault)
    let calls = 0
    const manager = new FileManager(new Workspace(new MemoryStorage()), () => false, async (path, count) => {
      calls++
      assert.equal(path, 'Old.md')
      assert.equal(count, 1)
      assert.ok(await vault.stat('Old.md'))
      assert.equal(await vault.stat('New.md'), null)
      return choice
    })
    manager.setVault(vault, cache)
    try {
      await cache.rebuild()
      const result = await manager.renameEntry({ kind: 'file', name: 'Old.md', path: 'Old.md' }, 'New.md')
      assert.equal(calls, 1)
      assert.equal(result.path, choice === null ? 'Old.md' : 'New.md')
      assert.equal(await vault.read('Ref.md'), choice ? '[[New]] [[New#heading]]' : '[[Old]] [[Old#heading]]')
      if (choice === null) assert.equal(await vault.stat('New.md'), null)
      await manager.renameEntry({ kind: 'file', name: 'Unused.md', path: 'Unused.md' }, 'Renamed.md')
      assert.equal(calls, 1)
      assert.ok(await vault.stat('Renamed.md'))
    } finally { manager.dispose(); cache.dispose(); vault.dispose() }
  }
})

test('rename link setting takes effect without recreating FileManager', async () => {
  const vault = new Vault(new TestOpfsVault({ 'Old.md': '', 'Ref.md': '[[Old]]' }))
  await vault.initialize()
  const cache = await MetadataCache.create(vault)
  let enabled = false
  const manager = new FileManager(new Workspace(new MemoryStorage()), () => enabled)
  manager.setVault(vault, cache)
  try {
    await cache.rebuild()
    await manager.renameEntry({ kind: 'file', name: 'Old.md', path: 'Old.md' }, 'New.md')
    assert.equal(await vault.read('Ref.md'), '[[Old]]')
    await vault.write('Ref.md', '[[New]]')
    enabled = true
    await manager.renameEntry({ kind: 'file', name: 'New.md', path: 'New.md' }, 'Final.md')
    assert.equal(await vault.read('Ref.md'), '[[Final]]')
  } finally { manager.dispose(); cache.dispose(); vault.dispose() }
})

test('backlink rewrite preserves concurrent content and reports partial failure after rename', async () => {
  const vault = new Vault(new TestOpfsVault({ 'Old.md': '', 'Ref.md': '[[Old]]' }))
  await vault.initialize()
  const cache = await MetadataCache.create(vault)
  const manager = new FileManager(new Workspace(new MemoryStorage()))
  manager.setVault(vault, cache)
  try {
    await cache.rebuild()
    const write = vault.write.bind(vault)
    let injected = false
    vault.write = async (path, content, options) => {
      if (path === 'Ref.md' && options?.expectedContentHash && !injected) {
        injected = true
        await write(path, 'Concurrent edit [[Old]]')
      }
      return write(path, content, options)
    }
    await assert.rejects(manager.renameEntry({ kind: 'file', name: 'Old.md', path: 'Old.md' }, 'New.md'), /文件已重命名.*\nRef.md/)
    assert.equal(await vault.read('Ref.md'), 'Concurrent edit [[Old]]')
    assert.ok(await vault.stat('New.md'))
    assert.equal(await vault.stat('Old.md'), null)
  } finally { manager.dispose(); cache.dispose(); vault.dispose() }
})

test('FileManager moves a Vault entry and Vault updates its canonical tree', async () => {
  const workspace = new Workspace(new MemoryStorage())
  const manager = new FileManager(workspace)
  const adapter = new TestOpfsVault({
    'notes/topic.md': '# Topic',
    'archive/.keep': '',
  })
  const vault = new Vault(adapter)
  await vault.initialize()
  manager.setVault(vault)

  const moved = await manager.moveEntry(
    { kind: 'file', name: 'topic.md', path: 'notes/topic.md' },
    'archive',
  )

  assert.deepEqual(moved, {
    kind: 'file',
    name: 'topic.md',
    path: 'archive/topic.md',
  })
  assert.equal(await vault.read('archive/topic.md'), '# Topic')
  assert.equal(vault.getEntry('notes/topic.md'), null)
  assert.equal(vault.getEntry('archive/topic.md')?.parent,
    vault.getEntry('archive'))
  vault.dispose()
})

test('FileManager rejects moves without an open Vault', async () => {
  const manager = new FileManager(new Workspace(new MemoryStorage()))
  await assert.rejects(
    manager.moveEntry(
      { kind: 'file', name: 'topic.md', path: 'notes/topic.md' },
      'archive',
    ),
    /No Vault is open/,
  )
})

test('FileManager coordinates create, rename, and remove through Vault', async () => {
  const workspace = new Workspace(new MemoryStorage())
  const manager = new FileManager(workspace)
  const adapter = new TestOpfsVault()
  const vault = new Vault(adapter)
  await vault.initialize()
  manager.setVault(vault)

  const folder = await manager.createFolder('notes')
  const created = await manager.createFile('notes/a.md', '# A')
  const renamed = await manager.renameEntry(created, 'notes/b.md')
  await manager.removeEntry(renamed)

  assert.deepEqual(folder, {
    kind: 'folder',
    name: 'notes',
    path: 'notes',
  })
  assert.equal(await vault.stat('notes/a.md'), null)
  assert.equal(await vault.stat('notes/b.md'), null)
  assert.equal(vault.getEntry('notes'), vault.root.children[0])
  assert.equal(vault.getEntry('notes/a.md'), null)
  assert.equal(vault.getEntry('notes/b.md'), null)
  vault.dispose()
})

test('FileManager ignores an observed old-path delete echoed during rename', async () => {
  const workspace = new Workspace(new MemoryStorage())
  const manager = new FileManager(workspace)
  const adapter = new TestOpfsVault({ 'notes/a.md': '# A' })
  const vault = new Vault(adapter)
  await vault.initialize()
  manager.setVault(vault)
  const leaf = await workspace.openFile('notes/a.md')
  adapter.echoObservedDeleteDuringNextRename()

  await manager.renameEntry(
    { kind: 'file', name: 'a.md', path: 'notes/a.md' },
    'notes/b.md',
  )
  assert.deepEqual(leaf.getViewState(), {
    type: 'markdown',
    title: 'b.md',
    state: { path: 'notes/b.md' },
  })
  manager.dispose()
  vault.dispose()
})

test('Workspace opens a dropped file at an explicit target', async () => {
  const workspace = new Workspace(new MemoryStorage())
  workspace.registerFileViewType('pdf', 'pdf')
  const main = workspace.getRegionState('main').root
  assert.equal(main.type, 'tabs')
  if (main.type !== 'tabs') return

  const leaf = await workspace.openFile('documents/report.pdf', {
    tabsId: main.id,
    index: 0,
  })

  assert.deepEqual(leaf.getViewState(), {
    type: 'pdf',
    title: 'report.pdf',
    state: { path: 'documents/report.pdf' },
  })
  assert.equal(workspace.getRegionState('main').root.type, 'tabs')
})
