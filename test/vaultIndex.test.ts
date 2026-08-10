import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MemoryVault } from '../src/vault/MemoryVault.ts'
import { VaultIndex } from '../src/vault/VaultIndex.ts'
import { getVaultRecordStore } from '../src/vault/VaultRecordStore.ts'
import { PortableIndexStore } from '../src/sync/portableIndex.ts'

class CountingVault extends MemoryVault {
  listCalls = 0
  statCalls = 0

  override async list(path) {
    this.listCalls++
    return super.list(path)
  }

  override async stat(path) {
    this.statCalls++
    return super.stat(path)
  }
}

class PausedScanVault extends MemoryVault {
  private releaseScan: (() => void) | null = null
  private readonly scanGate = new Promise<void>((resolve) => {
    this.releaseScan = resolve
  })

  resumeScan(): void {
    this.releaseScan?.()
    this.releaseScan = null
  }

  override async list(path: string) {
    await this.scanGate
    return super.list(path)
  }
}

test('VaultIndex deduplicates concurrent full scans and indexes folder children', async () => {
  const vault = new CountingVault({
    'root.md': 'root',
    'notes/a.md': 'a',
    'notes/nested/b.md': 'b',
  })
  const index = new VaultIndex()
  index.setVault(vault)

  await Promise.all([index.ensureReady(), index.ensureReady(), index.rebuild()])

  assert.equal(vault.listCalls, 3) // root、notes、notes/nested 各一次
  assert.deepEqual(
    index.getChildren('').map((entry) => [entry.kind, entry.path]),
    [['folder', 'notes'], ['file', 'root.md']],
  )
  assert.deepEqual(
    index.getChildren('notes').map((entry) => entry.path),
    ['notes/nested', 'notes/a.md'],
  )
  assert.equal(index.getStat('notes/a.md')?.kind, 'file')
})

test('VaultIndex incrementally reflects create, rename, and delete events', async () => {
  const vault = new MemoryVault({ 'a.md': 'a' })
  const index = new VaultIndex()
  index.setVault(vault)
  await index.ensureReady()

  await vault.mkdir('notes')
  await index.refreshDirs([''])
  await vault.rename('a.md', 'notes/a.md')
  await index.refreshDirs(['', 'notes'])
  assert.deepEqual(index.getChildren('notes').map((entry) => entry.path), [
    'notes/a.md',
  ])

  await vault.remove('notes/a.md')
  await index.refreshDirs(['notes'])
  assert.deepEqual(index.getChildren('notes'), [])
})

test('VaultIndex skips automatic verification when background scanning is disabled', async () => {
  const vault = new CountingVault({ 'a.md': 'a' })
  const index = new VaultIndex()
  index.setBackgroundScanning(false)
  index.setVault(vault)

  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(index.isBackgroundScanningEnabled(), false)
  assert.equal(vault.listCalls, 0)

  // Without any restored index, ensureReady still performs the one scan needed
  // to make the file tree usable.
  await index.ensureReady()
  assert.equal(vault.listCalls, 1)
  assert.equal(index.getStat('a.md')?.kind, 'file')
})

test('VaultIndex restores a valid cache before background verification finishes', async () => {
  const vault = new PausedScanVault({ 'new.md': 'new' })
  await getVaultRecordStore(vault.cacheKey).saveIndex([{
      name: 'cached.md',
      path: 'cached.md',
      kind: 'file',
      mtime: 1,
      size: 6,
  }])
  const index = new VaultIndex()
  index.setVault(vault)

  await index.ensureReady()
  assert.deepEqual(index.getChildren('').map((entry) => entry.path), [
    'cached.md',
  ])

  vault.resumeScan()
  await index.whenSettled()
  assert.deepEqual(index.getChildren('').map((entry) => entry.path), [
    'new.md',
  ])
})

test('VaultIndex falls back to the portable index when device cache is empty', async () => {
  const vault = new PausedScanVault({ 'new.md': 'new' })
  await new PortableIndexStore(vault).publishSnapshot([{
    name: 'portable.md',
    path: 'portable.md',
    kind: 'file',
    mtime: 1,
    size: 8,
    contentHash: 'a'.repeat(64),
  }], [])
  const index = new VaultIndex()
  index.setVault(vault)

  await index.ensureReady()
  assert.deepEqual(index.getChildren('').map((entry) => entry.path), [
    'portable.md',
  ])

  vault.resumeScan()
  await index.whenSettled()
  assert.deepEqual(index.getChildren('').map((entry) => entry.path), [
    'new.md',
  ])
})

test('VaultIndex events update the index before notifying directory consumers', async () => {
  const vault = new MemoryVault({ 'a.md': 'a' })
  const index = new VaultIndex()
  index.setVault(vault)
  await index.whenSettled()

  const updated = new Promise<void>((resolve) => {
    const unsubscribe = index.on('change', (dirs) => {
      if (!dirs.includes('') || !index.getStat('b.md')) return
      unsubscribe()
      resolve()
    })
  })
  await vault.write('b.md', 'b')
  await updated

  assert.deepEqual(index.getChildren('').map((entry) => entry.path), [
    'a.md',
    'b.md',
  ])
})

test('VaultIndex removes an invalid cache and regenerates it from the vault', async () => {
  const vault = new MemoryVault({ 'actual.md': 'actual' })
  const store = getVaultRecordStore(vault.cacheKey)
  await store.saveIndex([{
      name: 'wrong.md',
      path: '../wrong.md',
      kind: 'file',
      mtime: 1,
      size: 1,
  }])
  const index = new VaultIndex()
  index.setVault(vault)
  await index.whenSettled()
  await index.flush()

  const regenerated = await store.load()
  assert.deepEqual(
    regenerated.records.map((entry) => entry.path),
    ['actual.md'],
  )
})

test('VaultIndex persists contentHash and clears it when file identity changes', async () => {
  const vault = new MemoryVault({ 'A.md': '# A' })
  const first = new VaultIndex()
  first.setVault(vault)
  await first.whenSettled()
  const stat = first.getStat('A.md')
  assert.ok(stat)
  const contentHash = 'a'.repeat(64)
  assert.equal(first.setContentHash('A.md', contentHash, stat), true)
  await first.flush()

  const restored = new VaultIndex()
  restored.setVault(vault)
  await restored.ensureReady()
  assert.equal(restored.getContentHash('A.md'), contentHash)

  await new Promise((resolve) => setTimeout(resolve, 2))
  const changed = new Promise<void>((resolve) => {
    const unsubscribe = restored.on('change', (dirs) => {
      if (!dirs.includes('')) return
      unsubscribe()
      resolve()
    })
  })
  await vault.write('A.md', '# changed')
  await changed
  assert.equal(restored.getContentHash('A.md'), null)
})
