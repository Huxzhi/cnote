import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  MetadataIndexArchive,
} from '../src/metadata/index/MetadataIndexArchive.ts'
import { MetadataIndexState } from '../src/metadata/index/MetadataIndexState.ts'
import { TestOpfsVault } from './support/opfs.ts'

interface Value {
  id: string
  text: string
}

interface Schema {
  path: Value
  metadata: Value
}

const definitions = {
  path: { validate: isValue },
  metadata: { validate: isValue },
}

test('MetadataIndexArchive exports Maps and then a HEAD-based delta', async () => {
  const vault = new TestOpfsVault()
  const state = new MetadataIndexState<Schema>(definitions)
  const archive = new MetadataIndexArchive(vault, state)
  await archive.initialize()
  state.replace('path', new Map([
    ['A.md', { id: 'A.md', text: 'path v1' }],
  ]))
  state.replace('metadata', new Map([
    ['hash-a', { id: 'hash-a', text: 'metadata' }],
  ]))

  const first = await archive.exportIndex()
  assert.equal(first.generation, 1)
  const firstHead = JSON.parse(await vault.read(
    '.cnote/metadataCache/HEAD.json',
  ))
  assert.deepEqual(Object.keys(firstHead.collections), ['metadata', 'path'])
  assert.deepEqual(firstHead.deltaHashes, [])

  state.replace('path', new Map([
    ['A.md', { id: 'A.md', text: 'path v2' }],
  ]))
  const second = await archive.exportIndex()
  assert.equal(second.generation, 2)
  const secondHead = JSON.parse(await vault.read(
    '.cnote/metadataCache/HEAD.json',
  ))
  assert.equal(secondHead.checkpointHash, firstHead.checkpointHash)
  assert.equal(secondHead.deltaHashes.length, 1)
  assert.notEqual(secondHead.tipHash, firstHead.tipHash)
  assert.deepEqual(state.readBase(), {
    headHash: second.headHash,
    tipHash: secondHead.tipHash,
    checkpointHash: secondHead.checkpointHash,
    generation: 2,
  })
})

test('MetadataIndexArchive clears an unsupported archive and runtime Maps', async () => {
  const vault = new TestOpfsVault({
    '.cnote/metadataCache/HEAD.json': JSON.stringify({ version: 1 }),
  })
  const state = new MetadataIndexState<Schema>(definitions)
  state.replace('path', new Map([
    ['A.md', { id: 'A.md', text: 'rebuild me' }],
  ]), { journal: false })
  const archive = new MetadataIndexArchive(vault, state)

  assert.equal(await archive.initialize(), null)
  assert.equal(await vault.stat('.cnote/metadataCache'), null)
  assert.deepEqual(state.read('path'), new Map())
  assert.deepEqual(state.read('metadata'), new Map())
})

function isValue(_key: string, value: unknown): value is Value {
  return typeof value === 'object' && value !== null &&
    typeof (value as Value).id === 'string' &&
    typeof (value as Value).text === 'string'
}
