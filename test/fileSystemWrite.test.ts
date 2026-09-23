import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isSwapPath, writeFileContent } from '../src/vault/adapters/fileSystemWrite.ts'
import { OpfsVault } from '../src/vault/adapters/opfs.ts'
import { FakeDirectoryHandle, FakeFileHandle } from './support/opfs.ts'
import { createRemoteProvider } from '../src/plugins/core/sync/remoteProvider.ts'
import { writeRemoteFileCatalog } from '../src/vault/adapters/opfsState.ts'

test('writes abort on write/close failure and preserve the original error if cleanup fails', async () => {
  for (const failure of ['none', 'write', 'close', 'create']) {
    const calls: string[] = []
    const original = new Error(failure)
    const file = { async createWritable() {
      if (failure === 'create') throw original
      return {
        async write() { calls.push('write'); if (failure === 'write') throw original },
        async close() { calls.push('close'); if (failure === 'close') throw original },
        async abort() { calls.push('abort'); throw new Error('cleanup') },
      }
    } } as unknown as FileSystemFileHandle
    if (failure === 'none') await writeFileContent(file, 'content')
    else await assert.rejects(writeFileContent(file, 'content'), (error) => error === original)
    assert.deepEqual(calls, failure === 'none' ? ['write', 'close']
      : failure === 'write' ? ['write', 'abort']
        : failure === 'close' ? ['write', 'close', 'abort'] : [])
  }
})

test('OPFS hides local and remote swap files, including restored catalogs, without deleting them', async () => {
  const root = new FakeDirectoryHandle('root')
  root.children.set('note.md', new FakeFileHandle('note.md', 'note'))
  root.children.set('note.md.crswap', new FakeFileHandle('note.md.crswap', 'partial'))
  const cacheKey = `swap-test-${Date.now()}-${Math.random()}`
  const vault = new OpfsVault(root as unknown as FileSystemDirectoryHandle, cacheKey)
  const entries = [
    { path: 'remote.md', size: 1, revision: '1' },
    { path: 'remote.md.CRSWAP', size: 1, revision: '2' },
  ]
  await writeRemoteFileCatalog(cacheKey, 'test', entries)
  await vault.restoreDeviceState()
  assert.deepEqual([...vault.getRemoteFiles().keys()], ['remote.md'])
  vault.setRemoteSource({ id: 'test', readOnly: true, async listFiles() { return entries },
    async readFile() { throw new Error('should not download') } })
  assert.deepEqual((await vault.refreshRemoteFiles()).map(e => e.path), ['remote.md'])
  assert.deepEqual((await vault.list('')).map(e => e.path), ['note.md', 'remote.md'])
  assert.ok(root.children.has('note.md.crswap'))
  await vault.restoreDeviceState()
  assert.deepEqual([...vault.getRemoteFiles().keys()], ['remote.md'])
})

test('GitHub directory listings exclude swap paths but preserve similarly named notes', async () => {
  const provider = createRemoteProvider({ provider: 'github', owner: 'test', repository: 'notes',
    branch: 'main', rootPath: '', token: '' }, async () => Response.json({ tree: [
      { path: 'A.md.crswap', type: 'blob', sha: '1' },
      { path: 'folder.CRSWAP/partial', type: 'blob', sha: '2' },
      { path: 'crswap.md', type: 'blob', sha: '3' },
    ] }))
  assert.deepEqual((await provider.listFiles()).map(e => e.path), ['crswap.md'])
  assert.equal(isSwapPath('notes/A.md.1.crswap'), true)
  assert.equal(isSwapPath('notes/crswap.md'), false)
})

test('observed swap events stay hidden, but committing a swap triggers a rescan', () => {
  class ObservedVault extends OpfsVault {
    publish(changes: Parameters<OpfsVault['publishObservedChanges']>[0]) {
      this.publishObservedChanges(changes)
    }
  }
  const vault = new ObservedVault(new FakeDirectoryHandle('root') as unknown as FileSystemDirectoryHandle, 'swap-events')
  const events: string[] = []
  for (const event of ['create', 'modify', 'delete', 'rename', 'rescan'] as const)
    vault.on(event, () => events.push(event))
  vault.publish([
    { type: 'create', path: 'a.crswap' },
    { type: 'modify', path: 'a.crswap' },
    { type: 'delete', path: 'a.crswap' },
    { type: 'rename', oldPath: 'a.crswap', newPath: 'b.crswap' },
  ])
  assert.deepEqual(events, [])
  vault.publish([{ type: 'rename', oldPath: 'a.crswap', newPath: 'a.md' }])
  assert.deepEqual(events, ['rescan'])
})
