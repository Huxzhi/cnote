import type {
  FileSystem,
  FsDirEntry,
  FsInfo,
  FsTarget,
} from '@deepseek-ai/dsh-fs'
import type { VaultFileRecord } from '../src/parser/types.ts'
import type { StoreMeta, VaultStore } from '../src/store.ts'

interface FakeFile {
  content: string
  version: string
}

export class FakeFs {
  readonly root = 'C:\\vault'
  private readonly files = new Map<string, FakeFile>()
  private readonly dirs = new Set<string>([''])
  private versionCounter = 0

  add(path: string, content: string, version = 'v1'): void {
    this.files.set(path, { content, version })
    const segments = path.split('/')
    let current = ''
    for (const segment of segments.slice(0, -1)) {
      current = current === '' ? segment : `${current}/${segment}`
      this.dirs.add(current)
    }
  }

  remove(path: string): void {
    this.files.delete(path)
  }

  async resolve(target: string): Promise<FsTarget> {
    const path = this.relative(target)
    return { targetKey: path, displayPath: target } as unknown as FsTarget
  }

  contains(parent: FsTarget, child: FsTarget): boolean {
    const base = parent.targetKey as unknown as string
    const value = child.targetKey as unknown as string
    return base === '' || value === base || value.startsWith(`${base}/`)
  }

  async listDir(target: FsTarget): Promise<FsDirEntry[]> {
    const directory = target.targetKey as unknown as string
    const prefix = directory === '' ? '' : `${directory}/`
    const children = new Map<string, FsDirEntry>()
    for (const path of this.files.keys()) {
      if (!path.startsWith(prefix)) continue
      const rest = path.slice(prefix.length)
      const name = rest.split('/')[0]
      if (!name || rest.includes('/')) continue
      children.set(name, {
        name,
        type: 'file',
        target: await this.resolve(`${this.root}\\${path.replaceAll('/', '\\')}`),
        version: this.files.get(path)?.version as never,
        size: Buffer.byteLength(this.files.get(path)?.content ?? '', 'utf8'),
      })
    }
    for (const dir of this.dirs) {
      if (dir === directory) continue
      if (!dir.startsWith(prefix)) continue
      const rest = dir.slice(prefix.length)
      if (!rest || rest.includes('/')) continue
      children.set(rest, {
        name: rest,
        type: 'directory',
        target: await this.resolve(`${this.root}\\${dir.replaceAll('/', '\\')}`),
      })
    }
    return [...children.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  async lstat(target: string): Promise<unknown> {
    const path = this.relative(target)
    if (this.dirs.has(path)) {
      return { type: 'directory', version: 'dir-v1' }
    }
    return this.files.has(path)
      ? { type: 'file', version: 'file-v1' }
      : undefined
  }

  async stat(target: FsTarget): Promise<FsInfo | undefined> {
    const path = target.targetKey as unknown as string
    const file = this.files.get(path)
    if (file) {
      return {
        type: 'file',
        version: file.version as never,
        size: Buffer.byteLength(file.content, 'utf8'),
      }
    }
    if (this.dirs.has(path)) {
      return { type: 'directory', version: 'dir-v1' as never }
    }
    return undefined
  }

  async readText(target: FsTarget): Promise<string> {
    const path = target.targetKey as unknown as string
    const file = this.files.get(path)
    if (!file) throw new Error(`missing ${path}`)
    return file.content
  }

  async readByteRange(): Promise<Uint8Array> {
    return new Uint8Array()
  }

  async writeText(
    target: FsTarget,
    content: string,
    intent?: { kind: 'createIfAbsent' } | { kind: 'replaceIfVersion'; version: string },
  ): Promise<{
    operation: 'create' | 'update'
    version: string
    before: string | null
    after: string
  }> {
    const path = target.targetKey as unknown as string
    const previous = this.files.get(path)
    if (intent?.kind === 'createIfAbsent' && previous) {
      throw fakeFsError('FS_NOT_OBSERVED')
    }
    if (intent?.kind === 'replaceIfVersion') {
      if (!previous) throw fakeFsError('FS_STALE_VERSION')
      if (previous.version !== intent.version) {
        throw fakeFsError('FS_STALE_VERSION')
      }
    }
    if (!previous && intent === undefined) {
      throw fakeFsError('FS_NOT_FOUND')
    }
    const version = `w${++this.versionCounter}`
    this.files.set(path, { content, version })
    return {
      operation: previous ? 'update' : 'create',
      version: version as never,
      before: previous?.content ?? null,
      after: content,
    }
  }

  asFileSystem(): FileSystem {
    return this as unknown as FileSystem
  }

  private relative(absolute: string): string {
    const normalized = absolute.replaceAll('\\', '/')
    const root = this.root.replaceAll('\\', '/')
    if (normalized === root) return ''
    if (normalized.startsWith(`${root}/`)) return normalized.slice(root.length + 1)
    return normalized.replace(/^\/+/, '')
  }
}

export class FakeStore implements VaultStore {
  readonly records: VaultFileRecord[]
  readonly puts: string[] = []
  readonly deletes: string[] = []
  revision: number
  readonly parserVersion = 1
  private readonly byPath = new Map<string, VaultFileRecord>()

  constructor(records: readonly VaultFileRecord[] = [], revision = 0) {
    this.records = [...records]
    this.revision = revision
    for (const record of records) this.byPath.set(record.path, record)
  }

  async put(record: VaultFileRecord): Promise<void> {
    this.puts.push(record.path)
    this.byPath.set(record.path, record)
    const index = this.records.findIndex((item) => item.path === record.path)
    if (index < 0) this.records.push(record)
    else this.records[index] = record
  }

  async delete(path: string): Promise<void> {
    this.deletes.push(path)
    this.byPath.delete(path)
    const index = this.records.findIndex((item) => item.path === path)
    if (index >= 0) this.records.splice(index, 1)
  }

  async saveMeta(meta: StoreMeta): Promise<void> {
    this.revision = meta.revision
  }

  async close(): Promise<void> {}
}

function fakeFsError(code: string): Error {
  const error = new Error(code)
  error.name = 'FsError'
  ;(error as Error & { code: string }).code = code
  return error
}

