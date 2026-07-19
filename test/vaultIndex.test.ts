import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MemoryVault } from '../src/vault/MemoryVault.ts'
import { VaultIndex } from '../src/vault/VaultIndex.ts'

class CountingVault extends MemoryVault {
  listCalls = 0
  statCalls = 0

  override async list(path) {
    this.listCalls++
    return super.list(path)
  }

  override async stat(path) {
    this.statCalls++
    return super.stat(path)
  }
}

test('VaultIndex deduplicates concurrent full scans and indexes folder children', async () => {
  const vault = new CountingVault({
    'root.md': 'root',
    'notes/a.md': 'a',
    'notes/nested/b.md': 'b',
  })
  const index = new VaultIndex()
  index.setVault(vault)

  await Promise.all([index.ensureReady(), index.ensureReady(), index.rebuild()])

  assert.equal(vault.listCalls, 3) // root、notes、notes/nested 各一次
  assert.deepEqual(
    index.getChildren('').map((entry) => [entry.kind, entry.path]),
    [['folder', 'notes'], ['file', 'root.md']],
  )
  assert.deepEqual(
    index.getChildren('notes').map((entry) => entry.path),
    ['notes/nested', 'notes/a.md'],
  )
  assert.equal(index.getStat('notes/a.md')?.kind, 'file')
})

test('VaultIndex incrementally reflects create, rename, and delete events', async () => {
  const vault = new MemoryVault({ 'a.md': 'a' })
  const index = new VaultIndex()
  index.setVault(vault)
  await index.ensureReady()

  await vault.mkdir('notes')
  await index.refreshDirs([''])
  await vault.rename('a.md', 'notes/a.md')
  await index.refreshDirs(['', 'notes'])
  assert.deepEqual(index.getChildren('notes').map((entry) => entry.path), [
    'notes/a.md',
  ])

  await vault.remove('notes/a.md')
  await index.refreshDirs(['notes'])
  assert.deepEqual(index.getChildren('notes'), [])
})
