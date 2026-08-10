import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  readDeviceOperationIntents,
  writeDeviceOperationIntent,
} from '../src/cache/deviceCache.ts'
import { readDeviceSyncOutbox } from '../src/cache/deviceCache.ts'
import { OpfsVault } from '../src/vault/opfs.ts'

class FakeFileHandle {
  readonly kind = 'file'
  readonly name: string
  bytes = new Uint8Array()
  modified = Date.now()

  constructor(name: string) {
    this.name = name
  }

  async getFile(): Promise<File> {
    const bytes = Uint8Array.from(this.bytes)
    return {
      size: bytes.byteLength,
      lastModified: this.modified,
      text: async () => new TextDecoder().decode(bytes),
      arrayBuffer: async () => bytes.buffer,
    } as File
  }

  async createWritable(): Promise<FileSystemWritableFileStream> {
    return {
      write: async (content: FileSystemWriteChunkType) => {
        if (typeof content === 'string') {
          this.bytes = new TextEncoder().encode(content)
        } else if (content instanceof ArrayBuffer) {
          this.bytes = new Uint8Array(content.slice(0))
        } else if (ArrayBuffer.isView(content)) {
          this.bytes = new Uint8Array(
            content.buffer.slice(
              content.byteOffset,
              content.byteOffset + content.byteLength,
            ),
          )
        } else {
          throw new Error('Unsupported fake write')
        }
        this.modified++
      },
      close: async () => {},
    } as FileSystemWritableFileStream
  }
}

class FakeDirectoryHandle {
  readonly kind = 'directory'
  readonly name: string
  readonly children = new Map<
    string,
    FakeDirectoryHandle | FakeFileHandle
  >()

  constructor(name: string) {
    this.name = name
  }

  async getDirectoryHandle(
    name: string,
    options: FileSystemGetDirectoryOptions = {},
  ): Promise<FileSystemDirectoryHandle> {
    const child = this.children.get(name)
    if (child instanceof FakeDirectoryHandle)
      return child as unknown as FileSystemDirectoryHandle
    if (child || !options.create) throw new Error(`Missing directory: ${name}`)
    const created = new FakeDirectoryHandle(name)
    this.children.set(name, created)
    return created as unknown as FileSystemDirectoryHandle
  }

  async getFileHandle(
    name: string,
    options: FileSystemGetFileOptions = {},
  ): Promise<FileSystemFileHandle> {
    const child = this.children.get(name)
    if (child instanceof FakeFileHandle)
      return child as unknown as FileSystemFileHandle
    if (child || !options.create) throw new Error(`Missing file: ${name}`)
    const created = new FakeFileHandle(name)
    this.children.set(name, created)
    return created as unknown as FileSystemFileHandle
  }

  async removeEntry(name: string): Promise<void> {
    if (!this.children.delete(name)) throw new Error(`Missing entry: ${name}`)
  }

  async *entries(): AsyncGenerator<
    [string, FileSystemDirectoryHandle | FileSystemFileHandle]
  > {
    for (const [name, child] of this.children) {
      yield [
        name,
        child as unknown as
          | FileSystemDirectoryHandle
          | FileSystemFileHandle,
      ]
    }
  }
}

test('OpfsVault supports managed working-copy mutations and persistent outbox state', async () => {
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
      .sort((left, right) => left.path.localeCompare(right.path))
      .map((record) => [record.path, record.operation]),
    [
      ['archive', 'set'],
      ['archive/data.bin', 'set'],
      ['docs', 'remove'],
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
