import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  acknowledgeDeviceSyncOutbox,
  acknowledgeDeviceEntryChanges,
  IndexedEntryDatabase,
  readDeviceEntries,
  readDeviceEntryChanges,
  readDeviceSyncOutbox,
  replaceDeviceEntries,
  upsertDeviceSyncOutbox,
} from '../src/lib/db/index.ts'
import { MetadataCache } from '../src/metadata/metadataCache.ts'
import { planFileSync, type SyncFileEntry } from '../src/sync/fileSync.ts'
import { SyncEngine } from '../src/sync/SyncEngine.ts'
import { scanVaultForSync } from '../src/sync/scanVault.ts'
import { TestOpfsVault } from './support/opfs.ts'
import { VaultIndex } from '../src/vault/index/VaultIndex.ts'
import { DatabaseArchive } from '../src/lib/db/DatabaseArchive.ts'
import { getPathEntryStore } from '../src/lib/db/PathEntryStore.ts'

const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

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

  await acknowledgeDeviceSyncOutbox(vaultKey, changedDuringPublish)
  assert.deepEqual(await readDeviceSyncOutbox(vaultKey), [])
})

test('metadata changes use an archive journal independent from sync state', async () => {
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

  await replaceDeviceEntries(vaultKey, 'metadata', new Map([
    [HASH_A, { ...value, tags: ['changed'] }],
  ]))
  const changed = await readDeviceEntryChanges(vaultKey)
  assert.equal(changed[0].collection, 'metadata')
  assert.equal(changed[0].key, HASH_A)
})

test('named database collections are isolated maps and journal only changed keys', async () => {
  const vaultKey = `test-named-entries-${Date.now()}-${Math.random()}`
  const database = new IndexedEntryDatabase(vaultKey)
  const paths = new Map([
    ['A.md', { name: 'A.md' }],
    ['folder/B.md', { name: 'B.md' }],
  ])
  const metadata = new Map([
    [HASH_A, { tags: ['one'] }],
  ])

  await database.save('path', paths)
  await database.save('metadata', metadata)

  assert.deepEqual(await database.read('path'), paths)
  assert.deepEqual(await database.read('metadata'), metadata)
  assert.deepEqual(
    (await database.changes()).map((change) => [
      change.collection,
      change.key,
      change.operation,
    ]),
    [
      ['metadata', HASH_A, 'set'],
      ['path', 'A.md', 'set'],
      ['path', 'folder/B.md', 'set'],
    ],
  )
})

class CountingBinaryVault extends TestOpfsVault {
  binaryReads: string[] = []

  override async readBinary(path: string): Promise<Uint8Array> {
    if (path !== '.cnote' && !path.startsWith('.cnote/'))
      this.binaryReads.push(path)
    return super.readBinary(path)
  }
}

class RevisionVault extends CountingBinaryVault {
  revision = 'revision-1'

  override async scanAll(options) {
    const batches = await super.scanAll(options)
    return batches.map((batch) => ({
      ...batch,
      entries: batch.entries.map((entry) =>
        entry.kind === 'file'
          ? {
              ...entry,
              stat: { ...entry.stat, sourceRevision: this.revision },
            }
          : entry),
    }))
  }

  override async stat(path: string) {
    const stat = await super.stat(path)
    return stat?.kind === 'file'
      ? { ...stat, sourceRevision: this.revision }
      : stat
  }
}

class LoggingBinaryVault extends TestOpfsVault {
  binaryWrites: string[] = []

  override async writeBinary(path: string, content: Uint8Array): Promise<void> {
    this.binaryWrites.push(path)
    await super.writeBinary(path, content)
  }
}

test('file sync planning uses a three-way base and preserves first-contact conflicts', () => {
  const entry = (
    path: string,
    contentHash: string,
  ): SyncFileEntry => ({
    path,
    name: path,
    kind: 'file',
    mtime: 1,
    size: 1,
    contentHash,
  })
  assert.deepEqual(
    planFileSync(
      [entry('local.md', HASH_A), entry('conflict.md', HASH_A)],
      [entry('remote.md', HASH_B), entry('conflict.md', HASH_B)],
      new Map(),
    ).map((operation) => operation.type),
    ['conflict', 'upload', 'download'],
  )
  assert.deepEqual(
    planFileSync(
      [],
      [entry('deleted.md', HASH_A)],
      new Map([['deleted.md', HASH_A]]),
    ),
    [{ type: 'delete-remote', path: 'deleted.md' }],
  )
  assert.deepEqual(
    planFileSync(
      [],
      [entry('delete-edit.md', HASH_B)],
      new Map([['delete-edit.md', HASH_A]]),
    ),
    [{
      type: 'conflict',
      path: 'delete-edit.md',
      remoteHash: HASH_B,
      baseHash: HASH_A,
    }],
  )
})

test('remote scans reuse native revisions and rehash when an ETag-like value changes', async () => {
  const vault = new RevisionVault({ 'asset.bin': 'same-size' })
  const first = await scanVaultForSync(vault)
  assert.deepEqual(vault.binaryReads, ['asset.bin'])

  vault.binaryReads.length = 0
  await scanVaultForSync(vault, first)
  assert.deepEqual(vault.binaryReads, [])

  vault.revision = 'revision-2'
  await scanVaultForSync(vault, first)
  assert.deepEqual(vault.binaryReads, ['asset.bin'])
})

test('Vault exports IndexedDB path and metadata through its database API', async () => {
  const vault = new CountingBinaryVault({
    'A.md': '# A',
    'asset.bin': 'first',
  })
  const index = new VaultIndex()
  const metadata = new MetadataCache(index)
  index.setVault(vault)
  vault.attachIndex(index)
  metadata.setVault(vault)
  const archive = new DatabaseArchive(vault, index, metadata)
  await index.whenSettled()
  await metadata.rebuild()

  const first = await archive.exportDatabase()
  assert.equal(first.generation, 1)
  assert.ok(index.getContentHash('A.md'))

  const unchanged = await archive.exportDatabase()
  assert.equal(unchanged.generation, 1)

  await vault.writeBinary('asset.bin', new TextEncoder().encode('other'))
  await index.refreshPath('asset.bin')
  const changed = await archive.exportDatabase()
  assert.equal(changed.generation, 2)

  const head = JSON.parse(await vault.read(
    '.cnote/index/database/HEAD.json',
  ))
  const checkpoint = JSON.parse(await vault.read(
    `.cnote/index/database/checkpoints/${head.checkpoint}.json`,
  ))
  const deviceRecord = (await getPathEntryStore(vault.cacheKey).load())
    .records.find((entry) => entry.path === 'A.md')
  assert.ok(deviceRecord)
  assert.equal('metadata' in deviceRecord, false)
  assert.equal((await readDeviceEntries(vault.cacheKey, 'metadata')).size, 1)
  assert.ok(checkpoint.entries.some((entry) =>
    entry.collection === 'path' && entry.key === 'A.md'))
  assert.ok(checkpoint.entries.some((entry) =>
    entry.collection === 'metadata'))

  vault.detachIndex()
  metadata.dispose()
  index.dispose()
})

test('SyncEngine reconciles a working Vault with a remote Vault incrementally', async () => {
  const local = new TestOpfsVault({ 'local.md': '# Local' })
  const remote = new TestOpfsVault({ 'remote.md': '# Remote' })
  const engine = new SyncEngine()
  engine.setVault(local)
  engine.setTarget({ id: 'memory://remote', remote })

  const first = await engine.sync()
  assert.equal(first.uploaded, 1)
  assert.equal(first.downloaded, 1)
  assert.equal(first.conflicts.length, 0)
  assert.equal(await remote.read('local.md'), '# Local')
  assert.equal(await local.read('remote.md'), '# Remote')
  assert.equal(await local.stat('.cnote/cache'), null)

  await local.remove('remote.md')
  const deletion = await engine.sync()
  assert.equal(deletion.deleted, 1)
  assert.equal(await remote.stat('remote.md'), null)

  await local.write('local.md', '# Changed locally')
  await remote.write('local.md', '# Changed remotely with another size')
  const conflicted = await engine.sync()
  assert.equal(conflicted.conflicts.length, 1)
  assert.equal(conflicted.conflicts[0].path, 'local.md')
  assert.equal(await local.read('local.md'), '# Changed locally')
  assert.equal(
    await remote.read('local.md'),
    '# Changed remotely with another size',
  )

  engine.dispose()
})

test('SyncEngine transfers immutable archive objects before HEAD', async () => {
  const local = new TestOpfsVault({
    '.cnote/index/database/deltas/object.json': 'delta',
    '.cnote/index/database/HEAD.json': 'head',
  })
  const remote = new LoggingBinaryVault()
  const engine = new SyncEngine()
  engine.setVault(local)
  engine.setTarget({ id: 'memory://archive-order', remote })

  await engine.sync()
  assert.deepEqual(remote.binaryWrites, [
    '.cnote/index/database/deltas/object.json',
    '.cnote/index/database/HEAD.json',
  ])
  engine.dispose()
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
