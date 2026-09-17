import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vault } from '../src/vault/vault.ts'
import { OpfsVault } from '../src/vault/adapters/opfs.ts'
import { TestOpfsVault } from './support/opfs.ts'

test('Vault retains the catalog on failed refresh and reopens downloaded bodies without a provider', async () => {
  const adapter = new TestOpfsVault({ 'local.md': '# local' })
  let fails = false
  adapter.setRemoteSource({
    id: 'offline-test', readOnly: true,
    listFiles: async () => {
      if (fails) throw new TypeError('Failed to fetch')
      return ['folder/downloaded.md', 'folder/remote.md'].map(path => ({ path, size: 4, revision: 'v1' }))
    },
    readFile: async () => new TextEncoder().encode('body'),
  })
  const vault = new Vault(adapter)
  await vault.initialize()
  await vault.refreshFileTree()
  assert.equal(vault.isFileDownloaded('folder/remote.md'), false)
  assert.equal(await vault.read('folder/downloaded.md'), 'body')
  await vault.whenSettled()
  assert.equal(vault.isFileDownloaded('folder/downloaded.md'), true)
  fails = true
  await assert.rejects(vault.refreshFileTree(), /Failed to fetch/)
  assert.equal(vault.getFileTreeStatus().refreshFailed, true)
  assert.equal(vault.getFiles().length, 3)
  const reopened = new OpfsVault(adapter.testRoot as unknown as FileSystemDirectoryHandle, adapter.cacheKey)
  await reopened.restoreDeviceState()
  const offline = new Vault(reopened)
  await offline.initialize()
  assert.equal(offline.getFiles().length, 3)
  assert.equal(await offline.read('folder/downloaded.md'), 'body')
  assert.deepEqual(await offline.readBinary('folder/downloaded.md'), new TextEncoder().encode('body'))
  await assert.rejects(offline.read('folder/remote.md'), /此文件尚未下载，需要联网/)
  fails = false
  await vault.refreshFileTree()
  assert.equal(vault.getFileTreeStatus().refreshFailed, false)
  offline.dispose()
  vault.dispose()
})

test('Vault can build a local-only tree without any saved remote catalog', async () => {
  const vault = new Vault(new TestOpfsVault({ 'notes/offline.md': '# offline' }))
  await vault.initialize()
  await vault.refreshFileTree()
  assert.equal(vault.getFileTreeStatus().hasSavedRemoteTree, false)
  assert.deepEqual(vault.getFiles().map(file => file.path), ['notes/offline.md'])
  assert.equal(vault.isFileDownloaded('notes/offline.md'), true)
  assert.equal(await vault.read('notes/offline.md'), '# offline')
  vault.dispose()
})
