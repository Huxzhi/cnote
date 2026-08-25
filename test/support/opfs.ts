import { OpfsVault } from '../../src/vault/adapters/opfs.ts'

let nextTestVaultId = 1

export class FakeFileHandle {
  readonly kind = 'file'
  readonly name: string
  bytes = new Uint8Array()
  modified = Date.now()

  constructor(name: string, content: string | Uint8Array = '') {
    this.name = name
    this.bytes = typeof content === 'string'
      ? new TextEncoder().encode(content)
      : Uint8Array.from(content)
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
          throw new Error('Unsupported fake OPFS write')
        }
        this.modified++
      },
      close: async () => {},
    } as FileSystemWritableFileStream
  }
}

export class FakeDirectoryHandle {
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
    if (child || !options.create)
      throw new Error(`Missing directory: ${name}`)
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

/** Exercises the production OpfsVault against deterministic fake OPFS handles. */
export class TestOpfsVault extends OpfsVault {
  readonly testRoot: FakeDirectoryHandle
  private echoDeleteDuringRename = false

  constructor(
    seed: Record<string, string | Uint8Array> = {},
    cacheKey = `test-opfs:${nextTestVaultId++}`,
  ) {
    const root = new FakeDirectoryHandle('root')
    seedRoot(root, seed)
    super(root as unknown as FileSystemDirectoryHandle, cacheKey)
    this.testRoot = root
  }

  emitObservedDelete(path: string): void {
    this.publishObservedChanges([{ type: 'delete', path }])
  }

  echoObservedDeleteDuringNextRename(): void {
    this.echoDeleteDuringRename = true
  }

  override async rename(oldPath: string, newPath: string): Promise<void> {
    if (this.echoDeleteDuringRename) {
      this.echoDeleteDuringRename = false
      this.emitObservedDelete(oldPath)
    }
    await super.rename(oldPath, newPath)
  }
}

function seedRoot(
  root: FakeDirectoryHandle,
  seed: Record<string, string | Uint8Array>,
): void {
  for (const [path, content] of Object.entries(seed)) {
    const parts = path.split('/').filter(Boolean)
    const name = parts.pop()
    if (!name) continue
    let dir = root
    for (const part of parts) {
      const existing = dir.children.get(part)
      if (existing instanceof FakeFileHandle)
        throw new Error(`Seed parent is a file: ${part}`)
      if (existing) dir = existing
      else {
        const created = new FakeDirectoryHandle(part)
        dir.children.set(part, created)
        dir = created
      }
    }
    dir.children.set(name, new FakeFileHandle(name, content))
  }
}
