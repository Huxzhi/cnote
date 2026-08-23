import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  readDeviceOperationIntents,
  readDeviceSyncOutbox,
  writeDeviceOperationIntent,
} from '../src/storage/IndexedDb.ts'
import {
  createManagedVaultIn,
  listManagedVaultsIn,
  managedVaultCacheKey,
  OpfsVault,
} from '../src/vault/adapters/opfs.ts'
import { FakeDirectoryHandle } from './support/opfs.ts'

test('browser managed Vaults use named OPFS roots and isolated cache keys', async () => {
  const root = new FakeDirectoryHandle('opfs')
  const first = await createManagedVaultIn(
    root as unknown as FileSystemDirectoryHandle,
    '工作',
  )
  const second = await createManagedVaultIn(
    root as unknown as FileSystemDirectoryHandle,
    '私人',
  )

  assert.equal(first.cacheKey, managedVaultCacheKey('工作'))
  assert.equal(second.cacheKey, managedVaultCacheKey('私人'))
  assert.deepEqual(
    (await listManagedVaultsIn(
      root as unknown as FileSystemDirectoryHandle,
    )).map((vault) => vault.name).sort(),
    ['工作', '私人'].sort(),
  )
  await first.write('only-first.md', '# First')
  assert.equal(await second.stat('only-first.md'), null)
  await assert.rejects(
    () => createManagedVaultIn(
      root as unknown as FileSystemDirectoryHandle,
      '工作',
    ),
    /已存在/,
  )
})

test('OpfsVault records file-level local mutations for sync', async () => {
  const root = new FakeDirectoryHandle('root')
  const cacheKey = `test-opfs-${Date.now()}-${Math.random()}`
  const vault = new OpfsVault(
    root as unknown as FileSystemDirectoryHandle,
    cacheKey,
  )

  await vault.write('note.md', '# Note')
  await vault.mkdir('docs')
  await vault.writeBinary('docs/data.bin', new Uint8Array([0, 255, 1]))
  await vault.rename('docs', 'archive')
  await vault.remove('note.md')

  assert.equal(await vault.stat('docs'), null)
  assert.deepEqual(
    await vault.readBinary('archive/data.bin'),
    new Uint8Array([0, 255, 1]),
  )
  assert.equal(await vault.stat('note.md'), null)
  assert.deepEqual(
    (await readDeviceSyncOutbox(cacheKey))
      .map((record) => [record.path, record.operation])
      .sort((left, right) => String(left[0]).localeCompare(String(right[0]))),
    [
      ['archive/data.bin', 'set'],
      ['docs/data.bin', 'remove'],
      ['note.md', 'remove'],
    ],
  )
})

test('OpfsVault replays an interrupted staged write on reopen', async () => {
  const root = new FakeDirectoryHandle('root')
  const cacheKey = `test-opfs-recovery-${Date.now()}-${Math.random()}`
  const vault = new OpfsVault(
    root as unknown as FileSystemDirectoryHandle,
    cacheKey,
  )

  await vault.write('seed.md', 'seed')
  const cnote = root.children.get('.cnote') as FakeDirectoryHandle
  const staging = cnote.children.get('opfs-staging') as FakeDirectoryHandle
  const staged = await staging.getFileHandle('recovery-write', {
    create: true,
  })
  const writable = await staged.createWritable()
  await writable.write('recovered')
  await writable.close()
  await writeDeviceOperationIntent(cacheKey, 'recovery-write', {
    operationId: 'recovery-write',
    type: 'write',
    path: 'recovered.md',
    stagePath: '.cnote/opfs-staging/recovery-write',
  })

  const reopened = new OpfsVault(
    root as unknown as FileSystemDirectoryHandle,
    cacheKey,
  )
  await reopened.recoverPendingOperations()

  assert.equal(await reopened.read('recovered.md'), 'recovered')
  assert.equal(
    await reopened.stat('.cnote/opfs-staging/recovery-write'),
    null,
  )
  assert.deepEqual(await readDeviceOperationIntents(cacheKey), [])
})
