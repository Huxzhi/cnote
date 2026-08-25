import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  acknowledgeDeviceSyncOutbox,
  DeviceMapStore,
  readDeviceSyncOutbox,
  upsertDeviceSyncOutbox,
} from '../src/storage/IndexedDb.ts'
import { MetadataCache } from '../src/metadata/metadataCache.ts'
import {
  SyncDownloadService,
  SyncRevisionStore,
} from '../src/plugins/core/sync/pullService.ts'
import type {
  RemoteFileEntry,
  RemoteFileSource,
} from '../src/plugins/core/sync/remoteProvider.ts'
import {
  SyncConfigStore,
  validateSyncConfig,
} from '../src/plugins/core/sync/syncConfig.ts'
import { Vault } from '../src/vault/vault.ts'
import { TestOpfsVault } from './support/opfs.ts'

test('device outbox coalesces paths and only acknowledges the published revision', async () => {
  const vaultKey = `test-outbox-${Date.now()}-${Math.random()}`
  await upsertDeviceSyncOutbox(vaultKey, 'note.md', 'set')
  const first = await readDeviceSyncOutbox(vaultKey)
  assert.equal(first.length, 1)
  assert.equal(first[0].localRevision, 1)

  await upsertDeviceSyncOutbox(vaultKey, 'note.md', 'set')
  await upsertDeviceSyncOutbox(vaultKey, 'removed.md', 'remove')
  await acknowledgeDeviceSyncOutbox(vaultKey, first)

  const changedDuringPublish = await readDeviceSyncOutbox(vaultKey)
  assert.deepEqual(
    changedDuringPublish.map((record) => [
      record.path,
      record.operation,
      record.localRevision,
    ]),
    [
      ['note.md', 'set', 2],
      ['removed.md', 'remove', 1],
    ],
  )
})

test('named IndexedDB collections isolate device-only sync data', async () => {
  const vaultKey = `test-named-entries-${Date.now()}-${Math.random()}`
  const storage = new DeviceMapStore(vaultKey)
  const config = new Map([['settings', { provider: 'none' }]])
  const revisions = new Map([['A.md', { base: null, local: 'one', remote: null }]])
  await storage.save('device-sync-config', config, { journal: false })
  await storage.save('device-sync-revisions', revisions, { journal: false })
  assert.deepEqual(await storage.read('device-sync-config'), config)
  assert.deepEqual(await storage.read('device-sync-revisions'), revisions)
})

test('sync credentials are device-local and isolated by OPFS Vault cache key', async () => {
  const first = new SyncConfigStore(`opfs:first-${Date.now()}`)
  const second = new SyncConfigStore(`opfs:second-${Date.now()}`)
  await first.save({
    provider: 'github',
    owner: 'owner',
    repository: 'notes',
    branch: 'main',
    rootPath: 'vault',
    token: 'secret',
  })
  assert.equal((await first.load()).provider, 'github')
  assert.deepEqual(await second.load(), { provider: 'none' })
  assert.throws(
    () => validateSyncConfig({ provider: 'none' }),
    /尚未配置/,
  )
})

class MemoryRemote implements RemoteFileSource {
  readonly id = 'memory:remote'
  readonly readOnly = true
  reads: string[] = []
  entries: RemoteFileEntry[]
  files: Map<string, Uint8Array>

  constructor(seed: Record<string, { content: string; revision: string }>) {
    this.files = new Map(Object.entries(seed).map(([path, value]) => [
      path,
      new TextEncoder().encode(value.content),
    ]))
    this.entries = Object.entries(seed).map(([path, value]) => ({
      path,
      size: this.files.get(path).byteLength,
      revision: value.revision,
    }))
  }

  async listFiles(): Promise<RemoteFileEntry[]> {
    return this.entries
  }

  async readFile(path: string): Promise<Uint8Array> {
    this.reads.push(path)
    return Uint8Array.from(this.files.get(path))
  }
}

test('new sync service downloads changed remote files without deleting local-only files', async () => {
  const vault = new TestOpfsVault({ 'local.md': '# Local' })
  const remote = new MemoryRemote({
    'Notes/A.md': { content: '# A', revision: 'a-1' },
    '.cnote/settings.json': { content: '{}', revision: 'settings-1' },
  })
  const service = new SyncDownloadService(vault)

  const first = await service.download(remote)
  assert.equal(first.downloaded, 2)
  assert.equal(await vault.read('Notes/A.md'), '# A')
  assert.equal(await vault.read('local.md'), '# Local')
  assert.deepEqual(await readDeviceSyncOutbox(vault.cacheKey), [])
  const state = (await new SyncRevisionStore(vault.cacheKey).read()).get(
    'Notes/A.md',
  )
  assert.equal(state?.remote, 'a-1')
  assert.equal(state?.base?.remote, 'a-1')
  assert.equal(state?.base?.local, state?.local)

  remote.reads.length = 0
  const unchanged = await service.download(remote)
  assert.equal(unchanged.downloaded, 0)
  assert.equal(unchanged.skipped, 2)
  assert.deepEqual(remote.reads, [])

  remote.entries = remote.entries.map((entry) =>
    entry.path === 'Notes/A.md' ? { ...entry, revision: 'a-2' } : entry)
  const changed = await service.download(remote)
  assert.equal(changed.downloaded, 1)
  assert.deepEqual(remote.reads, ['Notes/A.md'])
})

test('MetadataCache exports its runtime Maps through Vault files', async () => {
  const adapter = new TestOpfsVault({ 'A.md': '# A', 'asset.bin': 'first' })
  const vault = new Vault(adapter)
  await vault.initialize()
  const metadata = await MetadataCache.create(vault)
  await metadata.rebuild()

  const first = await metadata.save()
  assert.equal(first.generation, 1)
  assert.ok(metadata.get('A.md'))
  assert.equal('contentHash' in metadata.get('A.md')!, false)
  const head = JSON.parse(await vault.read(
    '.cnote/metadataCache/HEAD.json',
  ))
  const checkpoint = JSON.parse(await vault.read(
    `.cnote/metadataCache/checkpoints/${head.checkpointHash}.json`,
  ))
  const storedPath = checkpoint.entries.find((entry) =>
    entry.collection === 'path' && entry.key === 'A.md')?.value
  assert.ok(storedPath)
  assert.deepEqual(Object.keys(storedPath).sort(), [
    'hash',
    'mtime',
    'path',
    'size',
  ])
  assert.equal(checkpoint.entries.filter((entry) =>
    entry.collection === 'metadata').length, 1)
  const checkpointMetadataHashes = new Set(
    checkpoint.entries
      .filter((entry) => entry.collection === 'metadata')
      .map((entry) => entry.key),
  )
  assert.equal(checkpointMetadataHashes.has(storedPath.hash), true)
  assert.ok(checkpoint.entries.some((entry) =>
    entry.collection === 'path' && entry.key === 'A.md'))

  await vault.write('A.md', '# Changed')
  await metadata.whenIdle()
  const second = await metadata.save()
  assert.equal(second.generation, 2)
  assert.ok(metadata.getRevision('A.md'))
  const secondHead = JSON.parse(
    await vault.read('.cnote/metadataCache/HEAD.json'),
  )
  assert.equal(secondHead.deltaHashes.length, 1)
  const delta = JSON.parse(await vault.read(
    `.cnote/metadataCache/deltas/${secondHead.deltaHashes[0]}.json`,
  ))
  const metadataSet = delta.changes.findIndex((change) =>
    change.type === 'set' && change.collection === 'metadata')
  const pathSet = delta.changes.findIndex((change) =>
    change.type === 'set' && change.collection === 'path' &&
    change.key === 'A.md')
  assert.ok(metadataSet >= 0)
  assert.ok(pathSet > metadataSet)

  metadata.dispose()
  vault.dispose()

  const restoredVault = new Vault(adapter)
  await restoredVault.initialize()
  const restoredMetadata = await MetadataCache.create(restoredVault)
  assert.deepEqual(restoredMetadata.get('A.md')?.tags, [])
  restoredMetadata.dispose()
  restoredVault.dispose()
})

test('MetadataCache reads and writes its configured Vault archive path', async () => {
  const adapter = new TestOpfsVault({ 'Configured.md': '# configured' })
  const vault = new Vault(adapter)
  await vault.initialize()
  const metadata = await MetadataCache.create(vault, {
    archivePath: '.cnote/custom-metadata',
  })
  await metadata.rebuild()
  await metadata.save()

  assert.ok(await vault.stat('.cnote/custom-metadata/HEAD.json'))
  assert.equal(await vault.stat('.cnote/metadataCache'), null)
  metadata.dispose()
  vault.dispose()
})

test('OpfsVault binary writes preserve bytes and report byte size', async () => {
  const vault = new TestOpfsVault()
  const bytes = new Uint8Array([0, 255, 1, 128])
  await vault.writeBinary('asset.bin', bytes)
  bytes[0] = 99
  assert.deepEqual(
    await vault.readBinary('asset.bin'),
    new Uint8Array([0, 255, 1, 128]),
  )
  assert.equal((await vault.stat('asset.bin'))?.size, 4)
})
