import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  Vault,
  VaultWriteConflictError,
} from '../src/vault/vault.ts'
import { VaultAdapter } from '../src/vault/adapters/VaultAdapter.ts'
import { TestOpfsVault } from './support/opfs.ts'

test('content saves retain tree nodes without rescanning the vault', async () => {
  const adapter = new TestOpfsVault({ 'notes/a.md': 'old', 'b.md': 'unchanged' })
  const vault = new Vault(adapter)
  await vault.initialize()
  const node = vault.getEntry('notes/a.md')
  let scans = 0
  const scan = adapter.scanAll.bind(adapter)
  adapter.scanAll = async options => { scans++; return scan(options) }
  await vault.write('notes/a.md', 'updated text')
  await vault.whenSettled()
  assert.equal(scans, 0)
  assert.equal(vault.getEntry('notes/a.md'), node)
  assert.equal(node?.stat.size, 12)
  await vault.mkdir('.cnote/internal-test')
  await vault.write('.cnote/internal-test/settings.json', '{}')
  await vault.whenSettled()
  assert.equal(scans, 0)
  await Promise.all([vault.rebuild(), vault.rebuild(), vault.rebuild()])
  assert.equal(scans, 1)
  vault.dispose()
})

test('Vault builds one canonical node graph from adapter files', async () => {
  const adapter = new TestOpfsVault({
    'notes/a.md': '# A',
    'notes/nested/b.md': '# B',
    'top.md': '# Top',
  })
  const vault = new Vault(adapter)
  assert.equal(vault instanceof VaultAdapter, false)
  assert.equal(vault.adapter, adapter)
  await vault.initialize()

  const notes = vault.fileMap.get('notes')
  const nested = vault.fileMap.get('notes/nested')
  const file = vault.fileMap.get('notes/nested/b.md')
  assert.ok(notes?.kind === 'folder')
  assert.ok(nested?.kind === 'folder')
  assert.ok(file?.kind === 'file')
  assert.equal(vault.fileMap.get(''), vault.root)
  assert.ok(vault.root.children.includes(notes))
  assert.ok(notes.children.includes(nested))
  assert.ok(nested.children.includes(file))
  assert.equal(nested.parent, notes)
  assert.equal(file.parent, nested)
  assert.deepEqual(
    [...adapter.files.keys()].sort(),
    [...vault.fileMap.keys()].filter(Boolean).sort(),
  )

  vault.dispose()
})

test('adapter watchers count every open view for the same file', async () => {
  const adapter = new TestOpfsVault({ 'a.md': '# A' })
  const vault = new Vault(adapter)
  await vault.initialize()

  const stopFirst = vault.watchFile('a.md')
  const stopSecond = vault.watchFile('a.md')
  assert.equal(adapter.watchers.get('a.md'), 2)
  stopFirst()
  assert.equal(adapter.watchers.get('a.md'), 1)
  stopFirst()
  assert.equal(adapter.watchers.get('a.md'), 1)
  stopSecond()
  assert.equal(adapter.watchers.has('a.md'), false)

  vault.dispose()
})

test('Vault text writes reject a stale editor content hash', async () => {
  const adapter = new TestOpfsVault({ 'a.md': '# Original' })
  const vault = new Vault(adapter)
  await vault.initialize()

  const opened = await vault.readTextSnapshot('a.md')
  await adapter.write('a.md', '# External change')

  await assert.rejects(
    vault.writeText('a.md', '# Local change', {
      expectedContentHash: opened.contentHash,
    }),
    (error) => {
      assert.ok(error instanceof VaultWriteConflictError)
      assert.equal(error.path, 'a.md')
      assert.equal(error.expectedContentHash, opened.contentHash)
      assert.notEqual(error.actualContentHash, opened.contentHash)
      return true
    },
  )
  assert.equal(await vault.read('a.md'), '# External change')
  vault.dispose()
})

test('Vault text writes return the new baseline after a matching write', async () => {
  const adapter = new TestOpfsVault({ 'a.md': '# Original' })
  const vault = new Vault(adapter)
  await vault.initialize()

  const opened = await vault.readTextSnapshot('a.md')
  const savedHash = await vault.writeText('a.md', '# Saved', {
    expectedContentHash: opened.contentHash,
  })

  const saved = await vault.readTextSnapshot('a.md')
  assert.equal(saved.content, '# Saved')
  assert.equal(saved.contentHash, savedHash)
  vault.dispose()
})

test('Vault refreshes its own fileMap and applies visible-path rules', async () => {
  const adapter = new TestOpfsVault({
    'notes/a.md': '# A',
    'node_modules/pkg/index.js': 'ignored',
  })
  const vault = new Vault(adapter)
  await vault.initialize()

  assert.equal(vault.getEntry('node_modules'), null)
  await adapter.write('notes/b.md', '# B')
  await vault.whenSettled()
  assert.ok(vault.getEntry('notes/b.md'))

  await adapter.rename('notes/b.md', 'notes/c.md')
  await vault.whenSettled()
  assert.equal(vault.getEntry('notes/b.md'), null)
  assert.ok(vault.getEntry('notes/c.md'))

  vault.setExcludePatterns([])
  await vault.whenSettled()
  assert.ok(vault.getEntry('node_modules/pkg/index.js'))
  vault.dispose()
})

test('Vault emits structural and entry changes only when the scanned tree differs', async () => {
  const adapter = new TestOpfsVault({ 'notes/a.md': '# A' })
  const vault = new Vault(adapter)
  await vault.initialize()
  const structureChanges: string[][] = []
  const entryChanges: string[][] = []
  vault.on('structure-change', (paths) => structureChanges.push([...paths]))
  vault.on('entry-change', (paths) => entryChanges.push([...paths]))

  await vault.rebuild()
  assert.deepEqual(structureChanges, [])
  assert.deepEqual(entryChanges, [])

  await vault.write('notes/a.md', '# Updated')
  await vault.whenSettled()
  assert.deepEqual(structureChanges, [])
  assert.deepEqual(entryChanges, [['notes/a.md']])

  await vault.write('notes/b.md', '# B')
  await vault.whenSettled()
  assert.deepEqual(structureChanges, [['notes']])
  assert.deepEqual(entryChanges, [['notes/a.md']])
  vault.dispose()
})
