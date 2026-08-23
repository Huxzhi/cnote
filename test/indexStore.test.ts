import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  type ArchiveBaseState,
} from '../src/metadata/index/IncrementalIndexArchive.ts'
import { MetadataIndexState } from '../src/metadata/index/MetadataIndexState.ts'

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

test('MetadataIndexState isolates path and metadata Maps per App', async () => {
  const first = new MetadataIndexState<TestSchema>(definitions)
  const second = new MetadataIndexState<TestSchema>(definitions)
  first.replace('path', new Map([
    ['same', { id: 'same', value: 'first path' }],
  ]))
  first.replace('metadata', new Map([
    ['same', { id: 'same', value: 'first metadata' }],
  ]))
  second.replace('path', new Map([
    ['same', { id: 'same', value: 'second path' }],
  ]))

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

test('MetadataIndexState imports a base and replays local changes', async () => {
  const store = new MetadataIndexState<TestSchema>(definitions)
  store.replace('path', new Map([
    ['local', { id: 'local', value: 'local edit' }],
  ]))
  await store.importSnapshot([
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

  const capture = await store.capture()
  assert.deepEqual(capture.base, BASE)
  assert.ok(capture.entries.some((entry) => entry.key === 'remote'))
  assert.ok(capture.entries.some((entry) => entry.key === 'local'))
  assert.ok(capture.entries.some((entry) => entry.key === 'meta'))
  assert.equal(capture.pending.length, 1)
})

test('MetadataIndexState acknowledgement preserves a newer change', async () => {
  const store = new MetadataIndexState<TestSchema>(definitions)
  store.replace('path', new Map([
    ['note', { id: 'note', value: 'first' }],
  ]))
  const exported = await store.capture()
  store.replace('path', new Map([
    ['note', { id: 'note', value: 'second' }],
  ]))
  await store.acknowledge(exported.pending, BASE)

  const after = await store.capture()
  assert.equal(after.pending.length, 1)
  assert.ok(after.pending[0].localRevision > exported.pending[0].localRevision)
  assert.equal(
    (after.entries.find((entry) => entry.key === 'note')!.value as TestValue)
      .value,
    'second',
  )
})

test('MetadataIndexState rejects malformed values and clears as one unit', () => {
  const store = new MetadataIndexState<TestSchema>(definitions)
  assert.throws(() => store.replace(
    'path',
    new Map([['bad', { wrong: true } as never]]),
  ))
  store.replace('metadata', new Map([
    ['meta', { id: 'meta', value: 'valid' }],
  ]))
  store.clear()
  assert.deepEqual(store.read('path'), new Map())
  assert.deepEqual(store.read('metadata'), new Map())
  assert.equal(store.readBase(), null)
})

function isTestValue(_key: string, value: unknown): value is TestValue {
  return typeof value === 'object' && value !== null &&
    typeof (value as TestValue).id === 'string' &&
    typeof (value as TestValue).value === 'string'
}
