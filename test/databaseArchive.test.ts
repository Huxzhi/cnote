import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DatabaseArchive,
  IndexedEntryDatabase,
  MapDatabase,
} from '../src/lib/db/index.ts'
import { VaultArchiveStore } from '../src/vault/archive/VaultArchiveStore.ts'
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

test('DatabaseArchive exports two isolated Maps and then a HEAD-based delta', async () => {
  const vault = new TestOpfsVault()
  const raw = new IndexedEntryDatabase(vault.cacheKey)
  const database = new MapDatabase<Schema>(vault.cacheKey, definitions)
  const archive = new DatabaseArchive(
    new VaultArchiveStore(vault),
    database,
  )
  await archive.initialize()
  await raw.save('path', new Map([
    ['A.md', { id: 'A.md', text: 'path v1' }],
  ]))
  await raw.save('metadata', new Map([
    ['hash-a', { id: 'hash-a', text: 'metadata' }],
  ]))

  const first = await archive.exportDatabase()
  assert.equal(first.generation, 1)
  const firstHead = JSON.parse(await vault.read(
    '.cnote/index/database/HEAD.json',
  ))
  assert.deepEqual(Object.keys(firstHead.collections), ['metadata', 'path'])
  assert.deepEqual(firstHead.deltaHashes, [])

  await raw.save('path', new Map([
    ['A.md', { id: 'A.md', text: 'path v2' }],
  ]))
  const second = await archive.exportDatabase()
  assert.equal(second.generation, 2)
  const secondHead = JSON.parse(await vault.read(
    '.cnote/index/database/HEAD.json',
  ))
  assert.equal(secondHead.checkpointHash, firstHead.checkpointHash)
  assert.equal(secondHead.deltaHashes.length, 1)
  assert.notEqual(secondHead.tipHash, firstHead.tipHash)
  assert.deepEqual(await database.readBase(), {
    headHash: second.headHash,
    tipHash: secondHead.tipHash,
    checkpointHash: secondHead.checkpointHash,
    generation: 2,
  })
})

test('DatabaseArchive clears an unsupported archive and disposable Maps', async () => {
  const vault = new TestOpfsVault({
    '.cnote/index/database/HEAD.json': JSON.stringify({ version: 1 }),
  })
  const raw = new IndexedEntryDatabase(vault.cacheKey)
  await raw.save('path', new Map([
    ['A.md', { id: 'A.md', text: 'rebuild me' }],
  ]), { journal: false })
  const database = new MapDatabase<Schema>(vault.cacheKey, definitions)
  const archive = new DatabaseArchive(
    new VaultArchiveStore(vault),
    database,
  )

  assert.equal(await archive.initialize(), null)
  assert.equal(await vault.stat('.cnote/index/database'), null)
  assert.deepEqual(await raw.read('path'), new Map())
  assert.deepEqual(await raw.read('metadata'), new Map())
})

function isValue(_key: string, value: unknown): value is Value {
  return typeof value === 'object' && value !== null &&
    typeof (value as Value).id === 'string' &&
    typeof (value as Value).text === 'string'
}
