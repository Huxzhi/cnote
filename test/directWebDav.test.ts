import assert from 'node:assert/strict'
import test from 'node:test'
import { DirectWebDavSync } from '../src/plugins/core/sync/directWebDav.ts'
import { WebDavProvider, type RemoteFileEntry } from '../src/plugins/core/sync/remoteProvider.ts'
import { SyncConfigStore } from '../src/plugins/core/sync/syncStorage.ts'
import { readPendingFileChanges } from '../src/vault/adapters/opfsState.ts'
import { OpfsVault } from '../src/vault/adapters/opfs.ts'
import { TestOpfsVault } from './support/opfs.ts'

const config = {
  provider: 'webdav', endpoint: 'https://dav.example/', rootPath: '笔记',
  username: 'alice', secret: 'secret', authMode: 'basic',
} as const

function fixture(vault: OpfsVault, seed: Record<string, string> = {}, openList = false) {
  const files = new Map<string, { bytes: Uint8Array; tag: string }>()
  const methods: string[] = []
  let version = 0
  const save = (path: string, value: string | Uint8Array) => {
    files.set(path, { bytes: typeof value === 'string' ? new TextEncoder().encode(value) : value, tag: `"${++version}"` })
  }
  for (const [path, value] of Object.entries(seed)) save(path, value)
  const hooks = { offline: false, lostResponse: false, beforePut: async () => {},
    afterPut: async () => {}, beforeGet: async () => {} }
  const provider = new WebDavProvider({ ...config, direct: true, openList }, async (url, init) => {
    if (hooks.offline) throw new Error('offline')
    const pathname = decodeURIComponent(new URL(String(url)).pathname)
    assert.ok(pathname.startsWith('/笔记/'))
    const path = pathname.slice('/笔记/'.length)
    const method = init?.method ?? 'GET'
    methods.push(method + ' ' + path)
    const headers = new Headers(init?.headers)
    if (openList) {
      assert.equal(headers.has('If-Match'), false)
      assert.equal(headers.has('If-None-Match'), false)
    }
    if (method === 'MKCOL') return new Response(null, { status: 201 })
    if (method === 'PUT') await hooks.beforePut()
    if (method === 'GET') await hooks.beforeGet()
    const file = files.get(path)
    if (headers.has('If-Match') && headers.get('If-Match') !== file?.tag)
      return new Response(null, { status: 412 })
    if (method === 'GET') return file
      ? new Response(Uint8Array.from(file.bytes), { headers: openList ? {} : { ETag: file.tag } })
      : new Response(null, { status: 404 })
    if (method === 'DELETE') {
      if (!openList) assert.ok(headers.has('If-Match'))
      files.delete(path)
      return new Response(null, { status: 204 })
    }
    assert.equal(method, 'PUT')
    if (file && headers.get('If-None-Match') === '*') return new Response(null, { status: 412 })
    if (!openList) {
      if (file) assert.equal(headers.get('If-Match'), file.tag)
      else assert.equal(headers.get('If-None-Match'), '*')
    }
    save(path, new Uint8Array(init!.body as ArrayBuffer))
    await hooks.afterPut()
    if (hooks.lostResponse) throw new Error('disconnected after PUT')
    return new Response(null, { status: 204, headers: openList ? {} : { ETag: files.get(path)!.tag } })
  })
  provider.listFiles = async (): Promise<RemoteFileEntry[]> => [...files].map(([path, file]) => ({
    path, size: file.bytes.length, revision: openList ? 'etag:"unreliable"' : 'etag:' + file.tag,
  }))
  const connect = (adapter: OpfsVault) => {
    adapter.setRemoteSource(provider)
    return new DirectWebDavSync(adapter, provider, new AbortController().signal)
  }
  return { service: connect(vault), files, save, methods, hooks, connect,
    text: (path: string) => new TextDecoder().decode(files.get(path)?.bytes) }
}

test('OpenList records lazy reads before offline edits and verifies uploads without any conditional headers', async () => {
  const vault = new TestOpfsVault({})
  const remote = fixture(vault, { 'a.md': 'before', 'b.md': 'before' }, true)
  await remote.service.run(true)
  assert.deepEqual(remote.methods, [])
  assert.equal(await vault.read('a.md'), 'before')
  assert.equal(await vault.read('b.md'), 'before')
  await vault.write('a.md', 'offline')
  await vault.write('b.md', 'locally changed')
  remote.save('b.md', 'after!')
  const reopened = new OpfsVault(vault.testRoot as unknown as FileSystemDirectoryHandle, vault.cacheKey)
  await reopened.restoreDeviceState()
  const service = remote.connect(reopened)
  remote.methods.length = 0
  const result = await service.run(true)
  assert.deepEqual(result.errors, [])
  assert.deepEqual(result.conflicts, ['b.md'])
  assert.deepEqual(remote.methods, ['GET a.md', 'PUT a.md', 'GET a.md', 'GET b.md'])
  assert.equal(remote.text('a.md'), 'offline')
  assert.equal(remote.text('b.md'), 'after!')
  assert.equal(await reopened.read('b.md'), 'locally changed')
  await reopened.write('a.md', 'second')
  assert.equal((await service.run(false)).uploaded, 1)
  assert.equal(remote.text('a.md'), 'second')
})

test('OpenList never replaces an unseen same-name file or a remote edit during deletion', async () => {
  const vault = new TestOpfsVault({ 'note.md': 'my copy' })
  const remote = fixture(vault, {}, true)
  assert.equal((await remote.service.run(true)).uploaded, 1)
  await vault.remove('note.md')
  remote.save('note.md', 'updated')
  assert.deepEqual((await remote.service.run(false)).conflicts, ['note.md'])
  assert.equal(remote.text('note.md'), 'updated')
  await vault.write('new.md', 'created')
  remote.save('new.md', 'another')
  await remote.service.run(false)
  assert.equal(remote.text('new.md'), 'another')
  assert.ok(!remote.methods.includes('PUT new.md'))
})

test('OpenList checks confirmed contents before deletion and does not delete an unread file', async () => {
  const vault = new TestOpfsVault({})
  const remote = fixture(vault, { 'cached.md': 'cached', 'unread.md': 'unread' }, true)
  await remote.service.run(true)
  await vault.read('cached.md')
  await vault.remove('cached.md')
  await vault.remove('unread.md')
  const result = await remote.service.run(false)
  assert.deepEqual(result.errors, [])
  assert.deepEqual(result.conflicts, ['unread.md'])
  assert.equal(result.deleted, 1)
  assert.equal(remote.files.has('cached.md'), false)
  assert.equal(remote.text('unread.md'), 'unread')
})

test('OpenList verifies binary data after PUT, retains unconfirmed changes and retries a lost response', async () => {
  const vault = new TestOpfsVault({})
  const remote = fixture(vault, {}, true)
  await vault.writeBinary('a.bin', new Uint8Array([0, 254, 255]))
  remote.hooks.lostResponse = true
  assert.equal((await remote.service.run(true)).errors.length, 1)
  remote.hooks.lostResponse = false
  assert.deepEqual((await remote.service.run(false)).errors, [])
  assert.deepEqual(await readPendingFileChanges(vault.cacheKey), [])
  assert.equal(remote.methods.filter(method => method === 'PUT a.bin').length, 1)
  await vault.writeBinary('a.bin', new Uint8Array([0, 255, 254]))
  remote.hooks.afterPut = async () => remote.save('a.bin', 'unexpected contents')
  assert.deepEqual((await remote.service.run(false)).conflicts, ['a.bin'])
  assert.equal((await readPendingFileChanges(vault.cacheKey)).length, 1)
  assert.deepEqual(await vault.readBinary('a.bin'), new Uint8Array([0, 255, 254]))
})

test('old WebDAV configs remain pull-only and reject all mutations', async () => {
  const store = new SyncConfigStore('test-pull-only')
  await store.save(config)
  assert.deepEqual(await store.load(), config)
  const provider = new WebDavProvider(config)
  assert.equal(provider.readOnly, true)
  await assert.rejects(provider.publish('note.md', new Uint8Array(), null), /不允许/)
  await assert.rejects(provider.deleteFile('note.md', 'etag:"1"'), /不允许/)
})

test('weak validators never authorize overwrite or delete and PUT without a tag is verified', async () => {
  const methods: string[] = []
  const provider = new WebDavProvider({ ...config, direct: true }, async (_, init) => {
    methods.push(init?.method ?? 'GET')
    return init?.method === 'PUT' ? new Response(null, { status: 204 })
      : new Response('stored', { headers: { ETag: '"after"' } })
  })
  assert.equal(await provider.publish('weak.md', new Uint8Array(), 'etag:W/"old"'), null)
  assert.equal(await provider.deleteFile('weak.md', 'etag:W/"old"'), false)
  assert.deepEqual(methods, ['GET'])
  assert.equal(await provider.publish('new.md', new TextEncoder().encode('stored'), null), 'etag:"after"')
  assert.deepEqual(methods, ['GET', 'PUT', 'GET'])
  await assert.rejects(provider.publish('.cnote/settings.json', new Uint8Array(), null), /不允许/)
})

test('migration includes untracked and demo files, compares collisions and ignores historical deletes', async () => {
  const vault = new TestOpfsVault({ 'same.md': 'equal', 'old.md': 'old', 'existing.md': 'mine',
    '图片/a #.bin': new Uint8Array([0, 254, 255]), '.cnote/config.json': 'private' })
  await vault.remove('old.md')
  await vault.write('Home.md', 'example')
  const remote = fixture(vault, { 'old.md': 'remote', 'same.md': 'equal', 'existing.md': 'theirs', 'lazy.md': 'lazy' })
  const result = await remote.service.run(true)
  assert.deepEqual(result.conflicts, ['existing.md'])
  assert.equal(remote.text('old.md'), 'remote')
  assert.equal(await vault.read('old.md'), 'remote')
  assert.equal(remote.text('existing.md'), 'theirs')
  assert.equal(await vault.read('existing.md'), 'mine')
  assert.equal(remote.text('Home.md'), 'example')
  assert.deepEqual(remote.files.get('图片/a #.bin')?.bytes, new Uint8Array([0, 254, 255]))
  assert.equal(await vault.localStat('lazy.md'), null)
  assert.ok(!remote.methods.some(request => request.includes('.cnote') || request === 'PUT same.md'))
  assert.deepEqual((await readPendingFileChanges(vault.cacheKey)).map(change => change.path), ['existing.md'])
})

test('cache survives restart and offline edits retry without replacing a concurrent remote change', async () => {
  const vault = new TestOpfsVault({})
  const remote = fixture(vault, { 'a.md': 'original', 'b.md': 'before' })
  await remote.service.run(true)
  assert.equal(await vault.read('a.md'), 'original')
  assert.equal(await vault.read('b.md'), 'before')
  remote.hooks.offline = true
  await vault.write('a.md', 'offline')
  await vault.write('b.md', 'local')
  assert.equal((await remote.service.run(false)).errors.length, 2)
  const reopened = new OpfsVault(vault.testRoot as unknown as FileSystemDirectoryHandle, vault.cacheKey)
  await reopened.restoreDeviceState()
  assert.equal(await reopened.read('a.md'), 'offline')
  remote.hooks.offline = false
  remote.save('b.md', 'other')
  const result = await remote.connect(reopened).run(true)
  assert.deepEqual(result.conflicts, ['b.md'])
  assert.equal(remote.text('a.md'), 'offline')
  assert.equal(remote.text('b.md'), 'other')
  assert.equal(await reopened.read('b.md'), 'local')
})

test('new writes during a PUT survive acknowledgement and a lost response is idempotent', async () => {
  const vault = new TestOpfsVault({})
  const remote = fixture(vault)
  await vault.write('n.md', 'one')
  remote.hooks.beforePut = () => vault.write('n.md', 'two')
  await remote.service.run(true)
  assert.equal(remote.text('n.md'), 'one')
  assert.equal((await readPendingFileChanges(vault.cacheKey)).length, 1)
  remote.hooks.beforePut = async () => {}
  remote.hooks.lostResponse = true
  assert.equal((await remote.service.run(false)).errors.length, 1)
  remote.hooks.lostResponse = false
  const retry = await remote.service.run(false)
  assert.deepEqual(retry.conflicts, [])
  assert.equal(remote.text('n.md'), 'two')
  assert.deepEqual(await readPendingFileChanges(vault.cacheKey), [])
})

test('refresh updates clean bodies but cannot clobber an edit made during GET', async () => {
  const vault = new TestOpfsVault({})
  const remote = fixture(vault, { 'n.md': 'external' })
  await remote.service.run(true)
  await vault.read('n.md')
  remote.save('n.md', 'refresh')
  await remote.service.run(true)
  assert.equal(await vault.read('n.md'), 'refresh')
  remote.save('n.md', 'another')
  remote.hooks.beforeGet = () => vault.write('n.md', 'typing')
  const result = await remote.service.run(true)
  assert.equal(result.errors.length, 1)
  assert.equal(await vault.read('n.md'), 'typing')
})

test('remote remove follows a successful move, never a failed upload or a stale ETag', async () => {
  const vault = new TestOpfsVault({ 'first.md': 'note' })
  const remote = fixture(vault)
  await remote.service.run(true)
  await vault.rename('first.md', 'next.md')
  remote.hooks.offline = true
  await remote.service.run(false)
  assert.equal(remote.text('first.md'), 'note')
  remote.hooks.offline = false
  await remote.service.run(false)
  assert.equal(remote.text('next.md'), 'note')
  assert.equal(remote.files.has('first.md'), false)
  await vault.remove('next.md')
  remote.save('next.md', 'changed elsewhere')
  assert.deepEqual((await remote.service.run(false)).conflicts, ['next.md'])
  assert.equal(remote.text('next.md'), 'changed elsewhere')
})
