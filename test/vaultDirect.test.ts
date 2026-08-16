import assert from 'node:assert/strict'
import { test } from 'node:test'
import { VaultIndex } from '../src/vault/index/VaultIndex.ts'
import { TestOpfsVault } from './support/opfs.ts'

test('Vault directly exposes storage I/O and indexed tree queries', async () => {
  const vault = new TestOpfsVault({
    'notes/deep.md': '# Deep',
    'notes/data.json': '{}',
    'readme.md': '# Root',
  })
  const index = new VaultIndex()
  index.setVault(vault)
  vault.attachIndex(index)

  await vault.whenSettled()

  assert.deepEqual(vault.getRoot(), { kind: 'folder', name: '', path: '' })
  assert.deepEqual(
    vault.getChildren('').map((entry) => [entry.kind, entry.path]),
    [
      ['folder', 'notes'],
      ['file', 'readme.md'],
    ],
  )
  assert.deepEqual(
    vault.getFiles().map((entry) => entry.path).sort(),
    ['notes/data.json', 'notes/deep.md', 'readme.md'],
  )
  assert.deepEqual(
    vault.getMarkdownFiles().map((entry) => entry.path).sort(),
    ['notes/deep.md', 'readme.md'],
  )
  assert.equal(await vault.read('notes/deep.md'), '# Deep')

  const stat = index.getStat('readme.md')
  assert.ok(stat)
  const contentHash = 'a'.repeat(64)
  assert.equal(index.setContentHash('readme.md', contentHash, stat), true)
  assert.equal(vault.getContentHash('readme.md'), contentHash)

  const created: string[] = []
  vault.on('create', (path) => created.push(path))
  await vault.write('new.md', '# New')
  assert.deepEqual(created, ['new.md'])

  vault.detachIndex()
  index.dispose()
})
