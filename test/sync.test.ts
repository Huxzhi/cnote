import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  acknowledgePendingFileChanges,
  readPendingArchiveChanges,
  readPendingFileChanges,
  recordPendingFileChange,
} from '../src/vault/adapters/opfsState.ts'
import { MetadataCache } from '../src/metadata/metadataCache.ts'
import { SyncDownloadService } from '../src/plugins/core/sync/pullService.ts'
import type {
  RemoteFileEntry,
  RemoteFileSource,
} from '../src/plugins/core/sync/remoteProvider.ts'
import {
  validateSyncConfig,
} from '../src/plugins/core/sync/syncConfig.ts'
import {
  SyncConfigStore,
  SyncRevisionStore,
} from '../src/plugins/core/sync/syncStorage.ts'
import { Vault } from '../src/vault/vault.ts'
import { OpfsVault } from '../src/vault/adapters/opfs.ts'
import { TestOpfsVault } from './support/opfs.ts'

test('OPFS pending changes coalesce paths and acknowledge exact revisions', async () => {
  const vaultKey = `test-pending-changes-${Date.now()}-${Math.random()}`
  await recordPendingFileChange(vaultKey, 'note.md', 'set')
  const first = await readPendingFileChanges(vaultKey)
  assert.equal(first.length, 1)
  assert.equal(first[0].localRevision, 1)

  await recordPendingFileChange(vaultKey, 'note.md', 'set')
  await recordPendingFileChange(vaultKey, 'removed.md', 'remove')
  await acknowledgePendingFileChanges(vaultKey, first)

  const changedDuringPublish = await readPendingFileChanges(vaultKey)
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
  assert.equal(first.downloaded, 1)
  assert.equal((await vault.stat('Notes/A.md'))?.availability, 'remote')
  assert.equal(await vault.localStat('Notes/A.md'), null)
  assert.equal(await vault.read('Notes/A.md'), '# A')
  assert.equal(await vault.read('local.md'), '# Local')
  assert.deepEqual(await readPendingFileChanges(vault.cacheKey), [])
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

test('OPFS restores a complete logical Vault without materializing remote bodies', async () => {
  const cacheKey = `logical-vault-${Date.now()}-${Math.random()}`
  const first = new TestOpfsVault({}, cacheKey)
  const remote = new MemoryRemote({
    'Projects/Remote.md': { content: '# Remote', revision: 'remote-1' },
  })
  first.setRemoteSource(remote)
  await first.refreshRemoteFiles()

  const reopened = new OpfsVault(
    first.testRoot as unknown as FileSystemDirectoryHandle,
    cacheKey,
  )
  await reopened.restoreDeviceState()
  const vault = new Vault(reopened)
  await vault.initialize()

  assert.equal(vault.getEntry('Projects')?.kind, 'folder')
  assert.equal(vault.getEntry('Projects/Remote.md')?.kind, 'file')
  assert.equal(
    vault.getEntry('Projects/Remote.md')?.stat.availability,
    'remote',
  )
  assert.equal(await reopened.localStat('Projects/Remote.md'), null)

  const metadata = await MetadataCache.create(vault)
  remote.reads.length = 0
  await metadata.rebuild()
  assert.deepEqual(remote.reads, [])
  assert.equal(await reopened.localStat('Projects/Remote.md'), null)
  metadata.dispose()
  vault.dispose()
})

test('MetadataCache exports its runtime Maps through Vault files', async () => {
  const adapter = new TestOpfsVault({ 'A.md': '# A', 'asset.bin': 'first' })
  const vault = new Vault(adapter)
  await vault.initialize()
  const metadata = await MetadataCache.create(vault)
  await metadata.rebuild()

  const first = await metadata.save()
  assert.equal(first.generation, 1)
  assert.deepEqual(
    (await readPendingArchiveChanges(adapter.cacheKey)).map((change) => ({
      root: change.root,
      headHash: change.headHash,
      generation: change.generation,
    })),
    [{
      root: '.cnote/metadataCache',
      headHash: first.headHash,
      generation: first.generation,
    }],
  )
  assert.equal(
    (await readPendingFileChanges(adapter.cacheKey)).some((change) =>
      change.path.startsWith('.cnote/metadataCache/')),
    false,
  )
  const firstArchiveRevision = (
    await readPendingArchiveChanges(adapter.cacheKey)
  )[0].localRevision
  await metadata.save()
  assert.equal(
    (await readPendingArchiveChanges(adapter.cacheKey))[0].localRevision,
    firstArchiveRevision,
  )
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
  await metadata.whenSettled()
  const second = await metadata.save()
  assert.equal(second.generation, 2)
  assert.ok(metadata.getRevision('A.md'))
  const secondHead = JSON.parse(
    await vault.read('.cnote/metadataCache/HEAD.json'),
  )
  assert.equal(secondHead.deltas.length, 1)
  const runtimeDelta = secondHead.deltas[0]
  const delta = JSON.parse(await vault.read(
    `.cnote/metadataCache/deltas/${runtimeDelta.id}.json`,
  ))
  assert.equal(delta.id, runtimeDelta.id)
  const metadataSet = delta.changes.findIndex((change) =>
    change.type === 'set' && change.collection === 'metadata')
  const pathSet = delta.changes.findIndex((change) =>
    change.type === 'set' && change.collection === 'path' &&
    change.key === 'A.md')
  assert.ok(metadataSet >= 0)
  assert.ok(pathSet > metadataSet)

  const firstDeltaContent = JSON.stringify(delta)
  await vault.write('A.md', '# Changed again')
  await metadata.whenSettled()
  await metadata.save()
  const overwrittenHead = JSON.parse(await vault.read(
    '.cnote/metadataCache/HEAD.json',
  ))
  assert.equal(overwrittenHead.deltas.length, 1)
  assert.equal(overwrittenHead.deltas[0].id, runtimeDelta.id)
  const overwrittenDelta = await vault.read(
    `.cnote/metadataCache/deltas/${runtimeDelta.id}.json`,
  )
  assert.notEqual(overwrittenDelta, firstDeltaContent)

  // A checkpoint contains the complete Maps and starts a new runtime Delta id.
  for (let index = 0; index < 20; index++)
    await vault.write(`Generated-${index}.md`, `# ${index}`)
  await metadata.whenSettled()
  await metadata.save()
  const checkpointHead = JSON.parse(await vault.read(
    '.cnote/metadataCache/HEAD.json',
  ))
  assert.equal(checkpointHead.deltas.length, 0)

  await vault.write('A.md', '# After checkpoint')
  await metadata.whenSettled()
  await metadata.save()
  const rotatedHead = JSON.parse(await vault.read(
    '.cnote/metadataCache/HEAD.json',
  ))
  assert.equal(rotatedHead.deltas.length, 1)
  assert.notEqual(rotatedHead.deltas[0].id, runtimeDelta.id)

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

test('MetadataCache debounces runtime changes into automatic archive exports', async () => {
  const adapter = new TestOpfsVault({ 'A.md': '# A' })
  const vault = new Vault(adapter)
  await vault.initialize()
  const metadata = await MetadataCache.create(vault, {
    autoExportDelay: 25,
    autoExportMinInterval: 0,
  })
  await metadata.rebuild()

  await waitFor(async () =>
    (await vault.stat('.cnote/metadataCache/HEAD.json')) !== null)
  const firstHead = JSON.parse(
    await vault.read('.cnote/metadataCache/HEAD.json'),
  )

  await vault.write('A.md', '# Changed once')
  await vault.write('A.md', '# Changed twice')
  await metadata.whenSettled()
  await waitFor(async () => {
    const head = JSON.parse(
      await vault.read('.cnote/metadataCache/HEAD.json'),
    )
    return head.generation > firstHead.generation
  })

  const secondHead = JSON.parse(
    await vault.read('.cnote/metadataCache/HEAD.json'),
  )
  assert.equal(secondHead.generation, firstHead.generation + 1)
  assert.equal(secondHead.deltas.length, 1)
  metadata.dispose()
  vault.dispose()
})

test('a new MetadataCache lifetime appends a new runtime Delta UUID', async () => {
  const adapter = new TestOpfsVault({ 'A.md': '# A' })
  const firstVault = new Vault(adapter)
  await firstVault.initialize()
  const first = await MetadataCache.create(firstVault)
  await first.rebuild()
  await first.save()
  await firstVault.write('A.md', '# First runtime')
  await first.whenSettled()
  await first.save()
  const firstHead = JSON.parse(await firstVault.read(
    '.cnote/metadataCache/HEAD.json',
  ))
  const firstDeltaId = firstHead.deltas[0].id
  first.dispose()
  firstVault.dispose()

  const secondVault = new Vault(adapter)
  await secondVault.initialize()
  const second = await MetadataCache.create(secondVault)
  await secondVault.write('A.md', '# Second runtime')
  await second.whenSettled()
  await second.save()
  const secondHead = JSON.parse(await secondVault.read(
    '.cnote/metadataCache/HEAD.json',
  ))
  assert.equal(secondHead.deltas.length, 2)
  assert.equal(secondHead.deltas[0].id, firstDeltaId)
  assert.notEqual(secondHead.deltas[1].id, firstDeltaId)
  second.dispose()
  secondVault.dispose()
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

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeout = 1_000,
): Promise<void> {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('Timed out waiting for condition')
}
