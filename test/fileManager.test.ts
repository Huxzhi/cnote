import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FileManager } from '../src/fileManager.ts'
import { TestOpfsVault } from './support/opfs.ts'
import { Vault } from '../src/vault/vault.ts'
import { Workspace } from '../src/workspace/workspace.ts'

class MemoryStorage {
  private readonly values = new Map<string, string>()

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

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
