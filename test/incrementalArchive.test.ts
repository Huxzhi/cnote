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
    if (output.delta) this.deltas.set(output.delta.id, output.delta.content)
    this.head = output.head.content
  }

  input(): ArchiveDocumentInput | null {
    if (!this.head) return null
    const references = inspectArchiveHead(this.head)
    return {
      head: this.head,
      checkpoint: this.checkpoints.get(references.checkpoint)!,
      deltas: references.deltas.map((delta) => this.deltas.get(delta.id)!),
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
    deltaId: '11111111-1111-4111-8111-111111111111',
    lastExportedRevision: 0,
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
    deltaId: '22222222-2222-4222-8222-222222222222',
    lastExportedRevision: 0,
  }
  const delta = await prepareArchiveExport(second, { head: documents.head! })
  documents.publish(delta)
  assert.equal(delta.snapshot.head.generation, 2)
  assert.equal(delta.snapshot.head.deltas.length, 1)
  assert.equal(delta.snapshot.head.deltas[0].id, second.deltaId)

  const overwritten = await prepareArchiveExport({
    ...second,
    entries: [
      { collection: 'people', key: 'u1', value: { name: 'Ada Lovelace' } },
      { collection: 'people', key: 'u2', value: { name: 'Lin' } },
    ],
    pending: [
      ...second.pending,
      { collection: 'people', key: 'u1', operation: 'set', localRevision: 5 },
    ],
    base: delta.token.base,
    lastExportedRevision: delta.token.lastExportedRevision,
  }, { head: documents.head! })
  documents.publish(overwritten)
  assert.equal(overwritten.snapshot.head.deltas.length, 1)
  assert.equal(overwritten.delta?.id, second.deltaId)
  assert.notEqual(
    overwritten.snapshot.head.deltas[0].hash,
    delta.snapshot.head.deltas[0].hash,
  )
  assert.equal(documents.deltas.size, 1)

  const restored = await loadArchiveDocuments(documents.input()!)
  assert.deepEqual(restored.entries, [
    { collection: 'people', key: 'u1', value: { name: 'Ada Lovelace' } },
    { collection: 'people', key: 'u2', value: { name: 'Lin' } },
  ])
})
