import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TestOpfsVault } from './support/opfs.ts'
import { VaultIndex } from '../src/vault/index/VaultIndex.ts'
import { getVaultIndexCache } from '../src/vault/index/VaultIndexCache.ts'
import { DEFAULT_INDEX_EXCLUDE_PATTERNS } from '../src/vault/index/filters.ts'
import { sameFileIdentity } from '../src/vault/index/vaultIndexState.ts'

test('file identity uses mtime + size, or native revision + size', () => {
  assert.equal(sameFileIdentity(
    { kind: 'file', mtime: 10, size: 20 },
    { kind: 'file', mtime: 10, size: 20 },
  ), true)
  assert.equal(sameFileIdentity(
    { kind: 'file', mtime: 10, size: 20 },
    { kind: 'file', mtime: 11, size: 20 },
  ), false)
  assert.equal(sameFileIdentity(
    { kind: 'file', mtime: 10, size: 20, sourceRevision: 'v1' },
    { kind: 'file', mtime: 99, size: 20, sourceRevision: 'v1' },
  ), true)
  assert.equal(sameFileIdentity(
    { kind: 'file', mtime: 10, size: 20, sourceRevision: 'v1' },
    { kind: 'file', mtime: 10, size: 20, sourceRevision: 'v2' },
  ), false)
})

class CountingVault extends TestOpfsVault {
  scanCalls = 0
  statCalls = 0

  override async scanAll(options) {
    this.scanCalls++
    return super.scanAll(options)
  }

  override async stat(path) {
    this.statCalls++
    return super.stat(path)
  }
}

class PausedScanVault extends TestOpfsVault {
  private releaseScan: (() => void) | null = null
  private readonly scanGate = new Promise<void>((resolve) => {
    this.releaseScan = resolve
  })

  resumeScan(): void {
    this.releaseScan?.()
    this.releaseScan = null
  }

  override async scanAll(options) {
    await this.scanGate
    return super.scanAll(options)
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

  assert.equal(vault.scanCalls, 1)
  assert.deepEqual(
    index.getChildren('').map((entry) => [entry.kind, entry.path]),
    [['folder', 'notes'], ['file', 'root.md']],
  )
  assert.deepEqual(
    index.getChildren('notes').map((entry) => entry.path),
    ['notes/nested', 'notes/a.md'],
  )
  assert.equal(index.getStat('notes/a.md')?.kind, 'file')
  assert.equal(index.getEntry('notes/a.md')?.name, 'a.md')
  assert.equal(index.getEntry('missing.md'), null)
})

test('VaultIndex incrementally reflects create, rename, and delete events', async () => {
  const vault = new TestOpfsVault({ 'a.md': 'a' })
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

test('VaultIndex excludes dependency caches and macOS metadata by default', async () => {
  const vault = new TestOpfsVault({
    'visible.md': 'visible',
    'node_modules/pkg/index.js': 'dependency',
    '.npm/_cacache/item': 'cache',
    '.DS_Store': 'finder',
    'assets/._cover.png': 'apple-double',
  })
  const index = new VaultIndex()
  index.setVault(vault)
  await index.whenSettled()

  assert.deepEqual(index.getEntries().map((entry) => entry.path), [
    'assets',
    'visible.md',
  ])
  assert.equal(index.getStat('node_modules/pkg/index.js'), null)
  assert.equal(index.getStat('.DS_Store'), null)
})

test('VaultIndex reapplies editable exclude patterns to scans and events', async () => {
  const vault = new TestOpfsVault({
    'keep.md': 'keep',
    'node_modules/pkg.js': 'dependency',
    '.DS_Store': 'finder',
  })
  const index = new VaultIndex()
  index.setExcludePatterns([])
  index.setVault(vault)
  await index.whenSettled()
  assert.ok(index.getStat('node_modules/pkg.js'))
  assert.ok(index.getStat('.DS_Store'))

  index.setExcludePatterns(DEFAULT_INDEX_EXCLUDE_PATTERNS)
  await index.whenSettled()
  assert.equal(index.getStat('node_modules/pkg.js'), null)
  assert.equal(index.getStat('.DS_Store'), null)

  await vault.write('node_modules/new.js', 'new dependency')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(index.getStat('node_modules/new.js'), null)
})

test('VaultIndex skips automatic verification when background scanning is disabled', async () => {
  const vault = new CountingVault({ 'a.md': 'a' })
  const index = new VaultIndex()
  index.setBackgroundScanning(false)
  index.setVault(vault)

  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(index.isBackgroundScanningEnabled(), false)
  assert.equal(vault.scanCalls, 0)

  // Without any restored index, ensureReady still performs the one scan needed
  // to make the file tree usable.
  await index.ensureReady()
  assert.equal(vault.scanCalls, 1)
  assert.equal(index.getStat('a.md')?.kind, 'file')
})

test('VaultIndex restores a valid cache before background verification finishes', async () => {
  const vault = new PausedScanVault({ 'new.md': 'new' })
  await getVaultIndexCache(vault.cacheKey).save([
    {
      name: 'cached.md',
      path: 'cached.md',
      kind: 'file',
      mtime: 1,
      size: 6,
    },
    {
      name: 'node_modules',
      path: 'node_modules',
      kind: 'folder',
      mtime: 0,
      size: 0,
    },
    {
      name: 'pkg.js',
      path: 'node_modules/pkg.js',
      kind: 'file',
      mtime: 1,
      size: 3,
    },
    {
      name: '.DS_Store',
      path: '.DS_Store',
      kind: 'file',
      mtime: 1,
      size: 3,
    },
  ])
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

test('VaultIndex rebuilds from local files without a device cache', async () => {
  const vault = new TestOpfsVault({ 'new.md': 'new' })
  const index = new VaultIndex()
  index.setVault(vault)
  await index.ensureReady()
  assert.deepEqual(index.getChildren('').map((entry) => entry.path), [
    'new.md',
  ])
})

test('VaultIndex events update the index before notifying directory consumers', async () => {
  const vault = new TestOpfsVault({ 'a.md': 'a' })
  const index = new VaultIndex()
  index.setVault(vault)
  await index.whenSettled()

  const updated = new Promise<void>((resolve) => {
    const unsubscribe = index.on('structure-change', (dirs) => {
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
  const vault = new TestOpfsVault({ 'actual.md': 'actual' })
  const cache = getVaultIndexCache(vault.cacheKey)
  await cache.save([{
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

  const regenerated = await cache.load()
  assert.deepEqual(
    regenerated.map((entry) => entry.path),
    ['actual.md'],
  )
})

test('VaultIndex persists contentHash and clears it when file identity changes', async () => {
  const vault = new TestOpfsVault({ 'A.md': '# A' })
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
  let structureChanges = 0
  const unsubscribeStructure = restored.on('structure-change', () => {
    structureChanges++
  })
  const changed = new Promise<void>((resolve) => {
    const unsubscribe = restored.on('entry-change', (paths) => {
      if (!paths.includes('A.md')) return
      unsubscribe()
      resolve()
    })
  })
  await vault.write('A.md', '# changed')
  await changed
  unsubscribeStructure()
  assert.equal(restored.getContentHash('A.md'), null)
  assert.equal(structureChanges, 0)
})
