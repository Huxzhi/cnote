import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  type ArchiveBaseState,
  IndexedEntryDatabase,
  MapDatabase,
} from '../src/lib/db/index.ts'

interface TestValue {
  id: string
  value: string
}

interface TestSchema {
  path: TestValue
  metadata: TestValue
}

const definitions = {
  path: { validate: isTestValue },
  metadata: { validate: isTestValue },
}

const BASE: ArchiveBaseState = {
  headHash: 'a'.repeat(64),
  tipHash: 'b'.repeat(64),
  checkpointHash: 'c'.repeat(64),
  generation: 3,
}

test('MapDatabase isolates namespaces and path/metadata Maps', async () => {
  const firstKey = uniqueKey('first')
  const secondKey = uniqueKey('second')
  const firstRaw = new IndexedEntryDatabase(firstKey)
  const secondRaw = new IndexedEntryDatabase(secondKey)
  await firstRaw.save('path', new Map([
    ['same', { id: 'same', value: 'first path' }],
  ]))
  await firstRaw.save('metadata', new Map([
    ['same', { id: 'same', value: 'first metadata' }],
  ]))
  await secondRaw.save('path', new Map([
    ['same', { id: 'same', value: 'second path' }],
  ]))

  const first = new MapDatabase<TestSchema>(firstKey, definitions)
  const second = new MapDatabase<TestSchema>(secondKey, definitions)
  const firstCapture = await first.capture()
  const secondCapture = await second.capture()

  assert.deepEqual(firstCapture.entries.map((entry) => [
    entry.collection,
    entry.key,
    (entry.value as TestValue).value,
  ]), [
    ['metadata', 'same', 'first metadata'],
    ['path', 'same', 'first path'],
  ])
  assert.deepEqual(secondCapture.entries.map((entry) => [
    entry.collection,
    entry.key,
    (entry.value as TestValue).value,
  ]), [['path', 'same', 'second path']])
})

test('MapDatabase import records the complete base and replays local changes', async () => {
  const key = uniqueKey('merge')
  const raw = new IndexedEntryDatabase(key)
  await raw.save('path', new Map([
    ['local', { id: 'local', value: 'local edit' }],
  ]))
  const database = new MapDatabase<TestSchema>(key, definitions)

  await database.importSnapshot([
    {
      collection: 'path',
      key: 'remote',
      value: { id: 'remote', value: 'remote path' },
    },
    {
      collection: 'metadata',
      key: 'meta',
      value: { id: 'meta', value: 'remote metadata' },
    },
  ], BASE)

  const capture = await database.capture()
  assert.deepEqual(capture.base, BASE)
  assert.ok(capture.entries.some((entry) => entry.key === 'remote'))
  assert.ok(capture.entries.some((entry) => entry.key === 'local'))
  assert.ok(capture.entries.some((entry) => entry.key === 'meta'))
  assert.equal(capture.pending.length, 1)
})

test('acknowledging an export does not erase a newer change to the same key', async () => {
  const key = uniqueKey('ack')
  const raw = new IndexedEntryDatabase(key)
  await raw.save('path', new Map([
    ['note', { id: 'note', value: 'first' }],
  ]))
  const database = new MapDatabase<TestSchema>(key, definitions)
  const exported = await database.capture()

  await raw.save('path', new Map([
    ['note', { id: 'note', value: 'second' }],
  ]))
  await database.acknowledge(exported.pending, BASE)

  const after = await database.capture()
  assert.equal(after.pending.length, 1)
  assert.ok(after.pending[0].localRevision > exported.pending[0].localRevision)
  assert.equal(
    (after.entries.find((entry) => entry.key === 'note')!.value as TestValue)
      .value,
    'second',
  )
})

test('invalid disposable collection data clears both Maps and archive state', async () => {
  const key = uniqueKey('invalid')
  const raw = new IndexedEntryDatabase(key)
  await raw.save('path', new Map([['bad', { wrong: true }]]), {
    journal: false,
  })
  await raw.save('metadata', new Map([
    ['meta', { id: 'meta', value: 'valid but disposable' }],
  ]), { journal: false, state: { legacyCheckpointHash: 'old' } })
  const database = new MapDatabase<TestSchema>(key, definitions)

  await database.initialize()

  assert.deepEqual(await raw.read('path'), new Map())
  assert.deepEqual(await raw.read('metadata'), new Map())
  assert.equal(await raw.readState(), null)
})

function isTestValue(_key: string, value: unknown): value is TestValue {
  return typeof value === 'object' && value !== null &&
    typeof (value as TestValue).id === 'string' &&
    typeof (value as TestValue).value === 'string'
}

function uniqueKey(label: string): string {
  return `map-database:${label}:${Date.now()}:${Math.random()}`
}
