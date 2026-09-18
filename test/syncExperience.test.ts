import test from 'node:test'
import assert from 'node:assert/strict'
import { syncConflictPaths } from '../src/plugins/core/sync/syncSummary.ts'
import { crc32, createBackupZip } from '../src/lib/zipBackup.ts'
import type { PendingFileChange } from '../src/vault/adapters/opfsState.ts'
import type { SyncFileRevisionState } from '../src/plugins/core/sync/syncStorage.ts'

test('sync status reports changed remote versions only for the active provider', () => {
  const pending = [{ path: 'changed.md' }, { path: 'same.md' }] as PendingFileChange[]
  const revisions = new Map<string, SyncFileRevisionState>([
    ['changed.md', { path: 'changed.md', providerId: 'one', base: {remote:'old',local:'x'}, remote:'new',local:'x',updatedAt:1 }],
    ['same.md', { path: 'same.md', providerId: 'one', base: {remote:'old',local:'x'}, remote:'old',local:'x',updatedAt:1 }],
    ['other.md', { path: 'other.md', providerId: 'two', base:null,remote:'new',local:'x',updatedAt:1 }],
  ])
  assert.deepEqual(syncConflictPaths(pending, revisions, 'one'), ['changed.md'])
  assert.deepEqual(syncConflictPaths(pending, revisions, undefined), [])
})

test('backup ZIP stores UTF-8 paths, bytes, CRC and directory offsets correctly', async () => {
  const text = new TextEncoder().encode('123456789')
  assert.equal(crc32(text), 0xcbf43926)
  async function* entries() { yield { path: 'vault/笔记.md', data: text } }
  const blob = await createBackupZip(entries())
  const buffer = await blob.arrayBuffer()
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)
  assert.equal(view.getUint32(0, true), 0x04034b50)
  const nameLength = view.getUint16(26, true)
  assert.equal(new TextDecoder().decode(bytes.slice(30, 30 + nameLength)), 'vault/笔记.md')
  assert.deepEqual(bytes.slice(30 + nameLength, 30 + nameLength + text.length), text)
  const central = view.getUint32(bytes.length - 6, true)
  assert.equal(view.getUint32(central, true), 0x02014b50)
  assert.equal(view.getUint32(central + 16, true), crc32(text))
  assert.equal(view.getUint32(central + 42, true), 0)
  await assert.rejects(createBackupZip(entries(), 1), /超过/)
  async function* unsafe() { yield {path:'../escape',data:text} }
  await assert.rejects(createBackupZip(unsafe()), /无效/)
})
