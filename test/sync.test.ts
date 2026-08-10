import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  acknowledgeDeviceSyncOutbox,
  readDeviceMetadata,
  readDeviceSyncOutbox,
  upsertDeviceSyncOutbox,
} from '../src/cache/deviceCache.ts'
import { MetadataCache } from '../src/metadata/metadataCache.ts'
import { planFileSync } from '../src/sync/fileSync.ts'
import { SyncEngine } from '../src/sync/SyncEngine.ts'
import {
  PortableIndexStore,
  type PortableFileEntry,
  type PortableMetadataEntry,
} from '../src/sync/portableIndex.ts'
import { scanVaultForSync } from '../src/sync/scanVault.ts'
import { MemoryVault } from '../src/vault/MemoryVault.ts'
import { VaultIndex } from '../src/vault/VaultIndex.ts'
import { getVaultRecordStore } from '../src/vault/VaultRecordStore.ts'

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

class CountingBinaryVault extends MemoryVault {
  binaryReads: string[] = []

  override async readBinary(path: string): Promise<Uint8Array> {
    this.binaryReads.push(path)
    return super.readBinary(path)
  }
}

class RevisionVault extends CountingBinaryVault {
  revision = 'revision-1'

  override async stat(path: string) {
    const stat = await super.stat(path)
    return stat?.kind === 'file'
      ? { ...stat, sourceRevision: this.revision }
      : stat
  }
}

test('PortableIndexStore publishes an immutable checkpoint followed by a delta', async () => {
  const vault = new MemoryVault()
  const store = new PortableIndexStore(vault)
  const files: PortableFileEntry[] = [
    {
      path: 'A.md',
      name: 'A.md',
      kind: 'file',
      mtime: 1,
      size: 3,
      contentHash: HASH_A,
    },
  ]
  const metadata: PortableMetadataEntry[] = [
    {
      path: 'A.md',
      contentHash: HASH_A,
      frontmatter: {},
      aliases: [],
      links: [],
      tags: [],
      lists: [],
    },
  ]

  const first = await store.publishSnapshot(files, metadata)
  assert.equal(first.head.generation, 1)
  assert.deepEqual(first.head.deltas, [])
  assert.equal(first.records[0].metadata?.aliases.length, 0)

  const second = await store.publishSnapshot(
    [{ ...files[0], size: 4, contentHash: HASH_B }],
    [{ ...metadata[0], contentHash: HASH_B }],
  )
  assert.equal(second.head.generation, 2)
  assert.equal(second.head.checkpoint, first.head.checkpoint)
  assert.equal(second.head.deltas.length, 1)
  const delta = JSON.parse(await vault.read(
    `.cnote/index/deltas/${second.head.deltas[0]}.json`,
  ))
  assert.deepEqual(delta.changes.map((change) => change.path), ['A.md'])

  const restored = await store.load()
  assert.deepEqual(restored?.files, second.files)
  assert.deepEqual(restored?.metadata, second.metadata)
})

test('PortableIndexStore rebases local changes when HEAD advances', async () => {
  const vault = new MemoryVault()
  const store = new PortableIndexStore(vault)
  const file = (path, contentHash) => ({
    path, name: path, kind: 'file', mtime: 1, size: 1, contentHash,
  })
  const first = await store.publishSnapshot([file('A.md', HASH_A)], [])
  await store.publishSnapshot([
    file('A.md', HASH_A),
    file('from-new-head.md', HASH_A),
  ], [])

  const local = {
    ...first.records[0],
    size: 2,
    contentHash: HASH_B,
    recordHash: HASH_B,
  }
  const merged = await store.publishDelta(
    [{ type: 'set', path: 'A.md', value: local }],
    [local],
  )

  assert.deepEqual(
    merged.records.map((record) => record.path),
    ['A.md', 'from-new-head.md'],
  )
  assert.equal(
    merged.records.find((record) => record.path === 'A.md').contentHash,
    HASH_B,
  )
})

test('portable import splits path records and content-addressed metadata', async () => {
  const vault = new MemoryVault({ 'A.md': '# A' })
  const files = await scanVaultForSync(vault)
  const contentHash = files[0].contentHash
  assert.ok(contentHash)
  await new PortableIndexStore(vault).publishSnapshot(files, [{
    path: 'A.md',
    contentHash,
    frontmatter: {},
    aliases: [],
    links: [],
    tags: ['portable'],
    lists: [],
  }])

  const index = new VaultIndex()
  const metadata = new MetadataCache(index)
  index.setVault(vault)
  metadata.setVault(vault)
  await metadata.rebuild()
  await metadata.flush()

  const record = (await getVaultRecordStore(vault.cacheKey).load()).records[0]
  assert.equal('metadata' in record, false)
  assert.deepEqual(metadata.getFileCache('A.md')?.tags, ['portable'])
  assert.equal((await readDeviceMetadata(vault.cacheKey)).length, 1)

  metadata.dispose()
  index.dispose()
})

test('file sync planning uses a three-way base and preserves first-contact conflicts', () => {
  const entry = (
    path: string,
    contentHash: string,
  ): PortableFileEntry => ({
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

test('PortableIndexStore rejects a HEAD whose chain tip is invalid', async () => {
  const vault = new MemoryVault()
  const store = new PortableIndexStore(vault)
  await store.publishSnapshot(
    [{
      path: 'A.md',
      name: 'A.md',
      kind: 'file',
      mtime: 1,
      size: 1,
      contentHash: HASH_A,
    }],
    [],
  )
  const head = JSON.parse(await vault.read('.cnote/index/HEAD.json'))
  head.head = HASH_B
  await vault.write('.cnote/index/HEAD.json', JSON.stringify(head))

  assert.equal(await store.load(), null)
})

test('PortableIndexStore replaces an invalid HEAD with a current checkpoint', async () => {
  const vault = new MemoryVault()
  const store = new PortableIndexStore(vault)
  const files = [{
    path: 'A.md',
    name: 'A.md',
    kind: 'file',
    mtime: 1,
    size: 1,
    contentHash: HASH_A,
  }]
  const previous = await store.publishSnapshot(files, [])
  await vault.write('.cnote/index/HEAD.json', JSON.stringify({
    version: 999,
    generation: 7,
    head: HASH_A,
    checkpoint: HASH_A,
    deltas: [],
  }))

  const reset = await store.publishSnapshot([{ ...files[0], size: 2 }], [])
  assert.equal(reset.head.version, 1)
  assert.equal(reset.head.generation, 1)
  assert.deepEqual(reset.head.deltas, [])
  assert.equal(
    await vault.stat(
      `.cnote/index/checkpoints/${previous.head.checkpoint}.json`,
    ),
    null,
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

test('SyncEngine hashes only files whose VaultIndex identity became dirty', async () => {
  const vault = new CountingBinaryVault({
    'A.md': '# A',
    'asset.bin': 'first',
  })
  const index = new VaultIndex()
  const metadata = new MetadataCache(index)
  index.setVault(vault)
  metadata.setVault(vault)
  const engine = new SyncEngine(index, metadata)
  engine.setVault(vault)

  const first = await engine.sync()
  assert.equal(first.generation, 1)
  assert.ok(index.getContentHash('A.md'))
  assert.ok(index.getContentHash('asset.bin'))
  assert.deepEqual(vault.binaryReads, ['asset.bin'])

  vault.binaryReads.length = 0
  const unchanged = await engine.sync()
  assert.equal(unchanged.generation, 1)
  assert.deepEqual(vault.binaryReads, [])

  await vault.writeBinary('asset.bin', new TextEncoder().encode('other'))
  const changed = await engine.sync()
  assert.equal(changed.generation, 2)
  assert.deepEqual(changed.changedPaths, ['asset.bin'])
  assert.deepEqual(vault.binaryReads, ['asset.bin'])

  const portable = await new PortableIndexStore(vault).load()
  const deviceRecord = (await getVaultRecordStore(vault.cacheKey).load())
    .records.find((entry) => entry.path === 'A.md')
  assert.ok(deviceRecord)
  assert.equal('metadata' in deviceRecord, false)
  assert.equal((await readDeviceMetadata(vault.cacheKey)).length, 1)
  assert.ok(portable?.records.find((entry) => entry.path === 'A.md')?.metadata)
  assert.equal(
    portable?.files.find((entry) => entry.path === 'asset.bin')?.contentHash,
    index.getContentHash('asset.bin'),
  )

  engine.dispose()
  metadata.dispose()
  index.dispose()
})

test('SyncEngine reconciles a working Vault with a remote Vault incrementally', async () => {
  const local = new MemoryVault({ 'local.md': '# Local' })
  const remote = new MemoryVault({ 'remote.md': '# Remote' })
  const index = new VaultIndex()
  const metadata = new MetadataCache(index)
  index.setVault(local)
  metadata.setVault(local)
  const engine = new SyncEngine(index, metadata)
  engine.setVault(local)
  engine.setTarget({ id: 'memory://remote', vault: remote })

  const first = await engine.sync()
  assert.equal(first.uploaded, 1)
  assert.equal(first.downloaded, 1)
  assert.equal(first.conflicts.length, 0)
  assert.equal(await remote.read('local.md'), '# Local')
  assert.equal(await local.read('remote.md'), '# Remote')
  assert.ok(await remote.stat('.cnote/index/HEAD.json'))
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
  metadata.dispose()
  index.dispose()
})

test('MemoryVault binary writes preserve bytes and report byte size', async () => {
  const vault = new MemoryVault()
  const bytes = new Uint8Array([0, 255, 1, 128])
  await vault.writeBinary('asset.bin', bytes)
  bytes[0] = 99

  assert.deepEqual(
    await vault.readBinary('asset.bin'),
    new Uint8Array([0, 255, 1, 128]),
  )
  assert.equal((await vault.stat('asset.bin'))?.size, 4)
})
