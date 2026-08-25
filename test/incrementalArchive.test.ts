import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  type ArchiveCapture,
  type ArchiveDocumentInput,
  type ArchiveDocumentOutput,
  inspectArchiveHead,
  loadArchiveDocuments,
  prepareArchiveExport,
} from '../src/metadata/cache/IncrementalArchive.ts'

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

  input(): ArchiveDocumentInput | null {
    if (!this.head) return null
    const references = inspectArchiveHead(this.head)
    return {
      head: this.head,
      checkpoint: this.checkpoints.get(references.checkpoint)!,
      deltas: references.deltas.map((hash) => this.deltas.get(hash)!),
    }
  }
}

test('pure incremental archive functions convert Maps to documents', async () => {
  const documents = new TestDocuments()
  const first: ArchiveCapture = {
    collections: ['people', 'preferences'],
    entries: [
      { collection: 'people', key: 'u1', value: { name: 'Ada' } },
      { collection: 'preferences', key: 'theme', value: 'dark' },
    ],
    pending: [
      { collection: 'people', key: 'u1', operation: 'set', localRevision: 1 },
      {
        collection: 'preferences',
        key: 'theme',
        operation: 'set',
        localRevision: 2,
      },
    ],
    base: null,
  }

  const checkpoint = await prepareArchiveExport(first, documents.input())
  documents.publish(checkpoint)
  assert.equal(checkpoint.snapshot.head.generation, 1)

  const second: ArchiveCapture = {
    collections: ['people', 'preferences'],
    entries: [
      { collection: 'people', key: 'u1', value: { name: 'Ada' } },
      { collection: 'people', key: 'u2', value: { name: 'Lin' } },
    ],
    pending: [
      { collection: 'people', key: 'u2', operation: 'set', localRevision: 3 },
      {
        collection: 'preferences',
        key: 'theme',
        operation: 'remove',
        localRevision: 4,
      },
    ],
    base: checkpoint.token.base,
  }
  const delta = await prepareArchiveExport(second, { head: documents.head! })
  documents.publish(delta)
  assert.equal(delta.snapshot.head.generation, 2)
  assert.equal(delta.snapshot.head.deltaHashes.length, 1)

  const restored = await loadArchiveDocuments(documents.input()!)
  assert.deepEqual(restored.entries, [
    { collection: 'people', key: 'u1', value: { name: 'Ada' } },
    { collection: 'people', key: 'u2', value: { name: 'Lin' } },
  ])
})
