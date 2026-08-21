import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  acknowledgeDeviceEntryChanges,
  acknowledgeDeviceSyncOutbox,
  IndexedEntryDatabase,
  MapDatabase,
  readDeviceEntries,
  readDeviceEntryChanges,
  readDeviceSyncOutbox,
  replaceDeviceEntries,
  upsertDeviceSyncOutbox,
} from '../src/lib/db/index.ts'
import { DatabaseArchive } from '../src/lib/db/DatabaseArchive.ts'
import {
  isCachedContentMetadata,
  MetadataCache,
} from '../src/metadata/metadataCache.ts'
import { SyncDownloadService } from '../src/plugins/core/sync/pullService.ts'
import type {
  RemoteFileEntry,
  RemoteFileProvider,
} from '../src/plugins/core/sync/remoteProvider.ts'
import {
  SyncConfigStore,
  validateSyncConfig,
} from '../src/plugins/core/sync/syncConfig.ts'
import { VaultIndex } from '../src/vault/index/VaultIndex.ts'
import { VaultArchiveStore } from '../src/vault/archive/VaultArchiveStore.ts'
import { isCachedVaultIndexEntry } from '../src/vault/index/VaultIndexCache.ts'
import { TestOpfsVault } from './support/opfs.ts'

const HASH_A = 'a'.repeat(64)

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

test('metadata changes use an archive journal independent from sync settings', async () => {
  const vaultKey = `test-archive-metadata-${Date.now()}-${Math.random()}`
  const value = {
    contentHash: HASH_A,
    frontmatter: {},
    aliases: [],
    links: [],
    tags: ['first'],
    lists: [],
  }
  await replaceDeviceEntries(vaultKey, 'metadata', new Map([[HASH_A, value]]))
  const first = await readDeviceEntryChanges(vaultKey)
  assert.deepEqual(
    first.map((record) => [record.collection, record.key, record.operation]),
    [['metadata', HASH_A, 'set']],
  )
  await acknowledgeDeviceEntryChanges(vaultKey, first)
  await replaceDeviceEntries(vaultKey, 'metadata', new Map([[HASH_A, value]]))
  assert.deepEqual(await readDeviceEntryChanges(vaultKey), [])
})

test('named database collections are isolated maps', async () => {
  const vaultKey = `test-named-entries-${Date.now()}-${Math.random()}`
  const database = new IndexedEntryDatabase(vaultKey)
  const paths = new Map([['A.md', { name: 'A.md' }]])
  const metadata = new Map([[HASH_A, { tags: ['one'] }]])
  await database.save('path', paths)
  await database.save('metadata', metadata)
  assert.deepEqual(await database.read('path'), paths)
  assert.deepEqual(await database.read('metadata'), metadata)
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

class MemoryRemote implements RemoteFileProvider {
  readonly id = 'memory:remote'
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

test('Vault exports IndexedDB path and metadata through its database archive', async () => {
  const vault = new TestOpfsVault({ 'A.md': '# A', 'asset.bin': 'first' })
  const index = new VaultIndex()
  const metadata = new MetadataCache(index)
  index.setVault(vault)
  vault.attachIndex(index)
  metadata.setVault(vault)
  const database = new MapDatabase(vault.cacheKey, {
    path: {
      validate: (key, value) =>
        isCachedVaultIndexEntry(value) && value.path === key,
    },
    metadata: {
      validate: (key, value) =>
        isCachedContentMetadata(value) && value.contentHash === key,
    },
  })
  const archive = new DatabaseArchive(
    new VaultArchiveStore(vault),
    database,
  )
  await database.initialize()
  await index.whenSettled()
  await metadata.rebuild()

  const first = await archive.exportDatabase()
  assert.equal(first.generation, 1)
  assert.ok(index.getContentHash('A.md'))
  const head = JSON.parse(await vault.read(
    '.cnote/index/database/HEAD.json',
  ))
  const checkpoint = JSON.parse(await vault.read(
    `.cnote/index/database/checkpoints/${head.checkpointHash}.json`,
  ))
  const deviceRecord = (await readDeviceEntries(vault.cacheKey, 'path'))
    .get('A.md')
  assert.ok(deviceRecord)
  assert.equal((await readDeviceEntries(vault.cacheKey, 'metadata')).size, 1)
  assert.ok(checkpoint.entries.some((entry) =>
    entry.collection === 'path' && entry.key === 'A.md'))

  vault.detachIndex()
  metadata.dispose()
  index.dispose()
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
