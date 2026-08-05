import assert from 'node:assert/strict'
import { test } from 'node:test'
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

const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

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

  const first = await store.publish(files, metadata)
  assert.equal(first.head.generation, 1)
  assert.deepEqual(first.head.files.deltas, [])
  assert.equal(first.head.metadata.basedOnFileHead, first.head.files.head)

  const second = await store.publish(
    [{ ...files[0], size: 4, contentHash: HASH_B }],
    [{ ...metadata[0], contentHash: HASH_B }],
  )
  assert.equal(second.head.generation, 2)
  assert.equal(second.head.files.checkpoint, first.head.files.checkpoint)
  assert.equal(second.head.files.deltas.length, 1)
  assert.equal(second.head.metadata.deltas.length, 1)

  const restored = await store.load()
  assert.deepEqual(restored?.files, second.files)
  assert.deepEqual(restored?.metadata, second.metadata)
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

test('PortableIndexStore rejects a HEAD that mixes file and metadata generations', async () => {
  const vault = new MemoryVault()
  const store = new PortableIndexStore(vault)
  await store.publish(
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
  head.metadata.basedOnFileHead = HASH_B
  await vault.write('.cnote/index/HEAD.json', JSON.stringify(head))

  assert.equal(await store.load(), null)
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
