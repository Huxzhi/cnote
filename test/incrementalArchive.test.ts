import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  IncrementalIndexArchive,
  type ArchiveBaseState,
  type ArchiveCapture,
  type IncrementalIndexStateAdapter,
  type ArchiveDocumentInput,
  type ArchiveDocumentOutput,
  type ArchiveEntry,
  type ArchivePendingChange,
} from '../src/metadata/index/IncrementalIndexArchive.ts'

class TestIndexState implements IncrementalIndexStateAdapter {
  entries: ArchiveEntry[]
  pending: ArchivePendingChange[]
  acknowledged: ArchivePendingChange[] = []
  base: ArchiveBaseState | null = null

  constructor(
    entries: ArchiveEntry[] = [],
    pending: ArchivePendingChange[] = [],
  ) {
    this.entries = entries
    this.pending = pending
  }

  async capture(): Promise<ArchiveCapture> {
    const collections = new Set([
      ...this.entries.map((entry) => entry.collection),
      ...this.pending.map((change) => change.collection),
    ])
    return {
      collections: [...collections].sort(),
      entries: structuredClone(this.entries),
      pending: structuredClone(this.pending),
      base: structuredClone(this.base),
    }
  }

  async importSnapshot(
    entries: readonly ArchiveEntry[],
    base: ArchiveBaseState,
  ): Promise<void> {
    this.entries = structuredClone(entries)
    this.base = structuredClone(base)
  }

  async acknowledge(
    changes: readonly ArchivePendingChange[],
    base: ArchiveBaseState,
  ): Promise<void> {
    this.acknowledged.push(...structuredClone(changes))
    const revisions = new Map(changes.map((change) => [
      `${change.collection}\0${change.key}`,
      change.localRevision,
    ]))
    this.pending = this.pending.filter((change) =>
      revisions.get(`${change.collection}\0${change.key}`) !==
        change.localRevision)
    this.base = structuredClone(base)
  }
}

class TestDocuments {
  head: string | null = null
  checkpoints = new Map<string, string>()
  deltas = new Map<string, string>()

  publish(output: ArchiveDocumentOutput): void {
    if (output.checkpoint)
      this.checkpoints.set(output.checkpoint.hash, output.checkpoint.content)
    if (output.delta) this.deltas.set(output.delta.hash, output.delta.content)
    this.head = output.head.content
  }

  input(archive: IncrementalIndexArchive): ArchiveDocumentInput | null {
    if (!this.head) return null
    const references = archive.inspectHead(this.head)
    return {
      head: this.head,
      checkpoint: this.checkpoints.get(references.checkpoint)!,
      deltas: references.deltas.map((hash) => this.deltas.get(hash)!),
    }
  }
}

test('incremental index archive converts in-memory Maps to documents', async () => {
  const documents = new TestDocuments()
  const state = new TestIndexState(
    [
      { collection: 'people', key: 'u1', value: { name: 'Ada' } },
      { collection: 'preferences', key: 'theme', value: 'dark' },
    ],
    [
      { collection: 'people', key: 'u1', operation: 'set', localRevision: 1 },
      {
        collection: 'preferences',
        key: 'theme',
        operation: 'set',
        localRevision: 1,
      },
    ],
  )
  const archive = new IncrementalIndexArchive(state)

  const checkpoint = await archive.prepareExport(documents.input(archive))
  documents.publish(checkpoint)
  await archive.acknowledgeExport(checkpoint.token)
  assert.equal(checkpoint.snapshot.head.generation, 1)
  assert.deepEqual(state.pending, [])

  state.entries = [
    { collection: 'people', key: 'u1', value: { name: 'Ada' } },
    { collection: 'people', key: 'u2', value: { name: 'Lin' } },
  ]
  state.pending = [
    { collection: 'people', key: 'u2', operation: 'set', localRevision: 1 },
    {
      collection: 'preferences',
      key: 'theme',
      operation: 'remove',
      localRevision: 2,
    },
  ]
  // Once the imported/published base is recorded, an incremental export only
  // needs HEAD plus the device change journal, not checkpoint/delta contents.
  const delta = await archive.prepareExport({ head: documents.head! })
  documents.publish(delta)
  await archive.acknowledgeExport(delta.token)
  assert.equal(delta.snapshot.head.generation, 2)
  assert.equal(delta.snapshot.head.deltaHashes.length, 1)

  const restoredState = new TestIndexState()
  const restored = new IncrementalIndexArchive(restoredState)
  await restored.importDocuments(documents.input(restored)!)
  assert.deepEqual(restoredState.entries, [
    { collection: 'people', key: 'u1', value: { name: 'Ada' } },
    { collection: 'people', key: 'u2', value: { name: 'Lin' } },
  ])
})
