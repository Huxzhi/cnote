import assert from 'node:assert/strict'
import test from 'node:test'
import type { VaultChangeBatch, VaultResolvedBatch } from '../src/api.ts'
import type { VaultConfigSnapshot } from '../src/config.ts'
import { VaultIndexer } from '../src/indexer.ts'
import { scanVault } from '../src/scanner.ts'
import { FakeFs, FakeStore } from './helpers.ts'

function config(maxNoteBytes = 1024 * 1024): VaultConfigSnapshot {
  return {
    vaultPath: 'C:\\vault',
    pathError: null,
    exclude: [],
    blockedPaths: [],
    watchMode: 'off',
    debounceMs: 300,
    pollIntervalMs: 5000,
    maxFiles: 1000,
    maxNoteBytes,
    maxDirectoryWatchers: 32,
    parseImageDimensions: false,
  }
}

interface Recorded {
  changed: VaultChangeBatch[]
  resolved: VaultResolvedBatch[]
  phases: string[]
}

function createIndexer(
  fs: FakeFs,
  store: FakeStore,
  recorded: Recorded,
  options: { maxNoteBytes?: number } = {},
) {
  const controller = new AbortController()
  const hooks = {
    onPhase: (phase: string) => recorded.phases.push(phase),
    onStatus: () => {},
    onChanged: (batch: VaultChangeBatch) => recorded.changed.push(batch),
    onResolved: (batch: VaultResolvedBatch) => recorded.resolved.push(batch),
    onError: () => {},
    onPersistence: () => {},
    onDirectories: () => {},
  }
  const indexer = new VaultIndexer({
    fs: fs.asFileSystem(),
    rootPath: fs.root,
    rootTarget: { targetKey: '', displayPath: fs.root } as never,
    store,
    config: config(options.maxNoteBytes),
    generation: 1,
    signal: controller.signal,
    hooks,
    logger: { warn: () => {} },
  })
  return { indexer, controller }
}

async function scan(fs: FakeFs) {
  return scanVault(
    fs.asFileSystem(),
    { targetKey: '', displayPath: fs.root } as never,
    { exclude: [], maxFiles: 1000 },
    new AbortController().signal,
  )
}

test('indexes notes, links and attachments on the first scan', async () => {
  const fs = new FakeFs()
  fs.add('Note.md', '# Note\n\n[[Target]] #tag')
  fs.add('Target.md', '# Target')
  fs.add('assets/pic.png', 'fake-image')
  const store = new FakeStore()
  const recorded: Recorded = { changed: [], resolved: [], phases: [] }
  const { indexer } = createIndexer(fs, store, recorded)

  await indexer.initialScan(await scan(fs))

  const counts = indexer.counts
  assert.equal(counts.fileCount, 3)
  assert.equal(counts.noteCount, 2)
  assert.equal(counts.attachmentCount, 1)
  assert.equal(counts.linkCount, 1)
  assert.equal(counts.unresolvedLinkCount, 0)
  assert.equal(indexer.currentRevision, 1)
  assert.deepEqual(store.puts.sort(), [
    'Note.md',
    'Target.md',
    'assets/pic.png',
  ])
  assert.equal(recorded.changed.length, 0)
  assert.equal(recorded.resolved.length, 0)

  const note = indexer.getRecord('Note.md')
  assert.equal(note?.metadata.title, 'Note')
  assert.deepEqual(note?.metadata.tags, ['tag'])
  assert.equal(indexer.links.getBacklinks('Target.md')[0]?.source, 'Note.md')
  assert.equal(indexer.getRecord('assets/pic.png')?.metadata.attachment?.mime, 'image/png')
})

test('re-parses only changed files and emits changed/resolved batches', async () => {
  const fs = new FakeFs()
  fs.add('Note.md', '[[Target]]')
  fs.add('Target.md', '# Target')
  const store = new FakeStore()
  const recorded: Recorded = { changed: [], resolved: [], phases: [] }
  const { indexer } = createIndexer(fs, store, recorded)
  await indexer.initialScan(await scan(fs))
  const initialPuts = store.puts.length

  fs.add('Note.md', '[[Other]]', 'v2')
  await indexer.refreshAll('watch')

  assert.equal(store.puts.length, initialPuts + 1)
  assert.equal(store.puts.at(-1), 'Note.md')
  assert.equal(recorded.changed.length, 1)
  assert.deepEqual(recorded.changed[0]?.upserts, ['Note.md'])
  assert.deepEqual(recorded.changed[0]?.removals, [])
  assert.equal(recorded.resolved.length, 1)
  assert.deepEqual(recorded.resolved[0]?.sources, ['Note.md'])
  assert.deepEqual(recorded.resolved[0]?.targets, ['Target.md'])
  assert.equal(indexer.counts.unresolvedLinkCount, 1)
  assert.equal(indexer.currentRevision, 2)
})

test('removes missing files and clears their backlinks', async () => {
  const fs = new FakeFs()
  fs.add('Note.md', '[[Target]]')
  fs.add('Target.md', '# Target')
  const store = new FakeStore()
  const recorded: Recorded = { changed: [], resolved: [], phases: [] }
  const { indexer } = createIndexer(fs, store, recorded)
  await indexer.initialScan(await scan(fs))

  fs.remove('Target.md')
  await indexer.refreshAll('watch')

  assert.equal(indexer.getRecord('Target.md'), undefined)
  assert.deepEqual(store.deletes, ['Target.md'])
  assert.deepEqual(recorded.changed[0]?.removals, ['Target.md'])
  assert.equal(indexer.counts.unresolvedLinkCount, 1)
  assert.equal(indexer.links.getBacklinks('Target.md').length, 0)
})

test('does not re-parse unchanged files after a restart', async () => {
  const fs = new FakeFs()
  fs.add('Note.md', '# Note')
  fs.add('Other.md', '# Other')
  const store = new FakeStore()
  const first = createIndexer(
    fs,
    store,
    { changed: [], resolved: [], phases: [] },
  )
  await first.indexer.initialScan(await scan(fs))
  const putsAfterFirst = store.puts.length
  await first.indexer.dispose()

  const restartStore = new FakeStore(store.records, store.revision)
  const second = createIndexer(
    fs,
    restartStore,
    { changed: [], resolved: [], phases: [] },
  )
  await second.indexer.initialScan(await scan(fs))
  assert.equal(restartStore.puts.length, 0)
  assert.equal(putsAfterFirst, 2)
  assert.equal(second.indexer.counts.fileCount, 2)
  assert.equal(second.indexer.currentRevision, store.revision)
})

test('keeps limit failures on the file record instead of aborting the index', async () => {
  const fs = new FakeFs()
  fs.add('Big.md', 'x'.repeat(2048))
  fs.add('Small.md', 'small')
  const store = new FakeStore()
  const recorded: Recorded = { changed: [], resolved: [], phases: [] }
  const { indexer } = createIndexer(fs, store, recorded, { maxNoteBytes: 1024 })

  await indexer.initialScan(await scan(fs))

  assert.equal(indexer.counts.fileCount, 2)
  const big = indexer.getRecord('Big.md')
  assert.equal(big?.parseError?.code, 'VAULT_LIMIT_EXCEEDED')
  assert.equal(big?.contentHash, null)
  assert.equal(indexer.getRecord('Small.md')?.parseError, null)
})

test('settles without events when nothing changed', async () => {
  const fs = new FakeFs()
  fs.add('Note.md', '# Note')
  const store = new FakeStore()
  const recorded: Recorded = { changed: [], resolved: [], phases: [] }
  const { indexer } = createIndexer(fs, store, recorded)
  await indexer.initialScan(await scan(fs))
  await indexer.whenSettled()

  await indexer.refreshAll('manual')
  assert.equal(recorded.changed.length, 0)
  assert.equal(indexer.currentRevision, 1)
})
