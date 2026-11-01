import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import type { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import type { Config } from '../src/config.ts'
import { VaultIndexServiceImpl } from '../src/service.ts'
import { FakeFs } from './helpers.ts'

function volatile<T>(value: T) {
  return { get: () => value }
}

function makeConfig(vaultPath: string, blockedPaths: string[] = []): Config {
  return {
    vaultPath: volatile(vaultPath),
    exclude: volatile([]),
    blockedPaths: volatile(blockedPaths),
    watchMode: volatile('off'),
    debounceMs: volatile(300),
    pollIntervalMs: volatile(5000),
    maxFiles: volatile(1000),
    maxNoteBytes: volatile(1024 * 1024),
    maxDirectoryWatchers: volatile(32),
    parseImageDimensions: volatile(false),
  } as unknown as Config
}

class FakeFacility {
  private records = new Map<string, unknown>()
  private global: unknown

  async open(spec: {
    global?: { initial: unknown }
  }) {
    const records = this.records
    const facility = this
    return {
      name: 'fake',
      global: {
        get: () => facility.global ?? spec.global?.initial ?? {},
        set: async (value: unknown) => {
          facility.global = value
        },
      },
      table: () => ({
        entries: () => records.entries(),
        keys: () => records.keys(),
        get: (key: string) => records.get(key),
        get size() {
          return records.size
        },
        put: async (key: string, value: unknown) => {
          records.set(key, value)
        },
        delete: async (key: string) => records.delete(key),
        update: async () => undefined,
      }),
      close: async () => {},
    }
  }
}

function createService(
  fs: FakeFs,
  vaultPath: string,
  blockedPaths: string[] = [],
) {
  const ctx = new Context()
  ctx.provide('fs', fs.asFileSystem())
  ctx.provide('storageDomain', new FakeFacility() as unknown as DomainFacility)
  const service = new VaultIndexServiceImpl(
    ctx as never,
    makeConfig(vaultPath, blockedPaths),
  )
  return { ctx, service }
}

test('reports unconfigured status and rejects whenReady', async () => {
  const fs = new FakeFs()
  const { service } = createService(fs, '')
  await service.start()
  assert.equal(service.status.phase, 'unconfigured')
  assert.equal(service.status.ready, false)
  await assert.rejects(service.whenReady(), /尚未配置 Vault 路径/)
  await service.dispose()
})

test('whenReady can be awaited before the service starts', async () => {
  const fs = new FakeFs()
  fs.add('A.md', '# A')
  const { service } = createService(fs, fs.root)
  const ready = service.whenReady()
  await service.start()
  await ready
  assert.equal(service.status.ready, true)
  assert.equal(service.status.generation, 1)
  await service.dispose()
})

test('becomes ready, serves queries and paginates', async () => {
  const fs = new FakeFs()
  fs.add('A.md', '# A\n#alpha\n[[B]]')
  fs.add('B.md', '# B\n[[A]]')
  fs.add('C.md', '# C')
  const { service } = createService(fs, fs.root)

  await service.start()
  await service.whenReady()

  const status = service.status
  assert.equal(status.phase, 'ready')
  assert.equal(status.ready, true)
  assert.equal(status.fileCount, 3)
  assert.equal(status.linkCount, 2)
  assert.equal(status.unresolvedLinkCount, 0)
  assert.equal(status.activePath, fs.root)

  const all = service.listFiles()
  assert.equal(all.total, 3)
  assert.deepEqual(
    all.items.map((item) => item.path),
    ['A.md', 'B.md', 'C.md'],
  )

  const first = service.listFiles({ limit: 2 })
  assert.equal(first.items.length, 2)
  assert.ok(first.nextCursor)
  const second = service.listFiles({ limit: 2, cursor: first.nextCursor })
  assert.deepEqual(
    second.items.map((item) => item.path),
    ['C.md'],
  )
  assert.equal(second.nextCursor, null)

  assert.deepEqual(service.getTags(), ['alpha'])
  assert.equal(service.findByTag('ALPHA').total, 1)
  assert.equal(service.getMetadata('A.md')?.title, 'A')
  assert.equal(service.getBacklinks('B.md')[0]?.source, 'A.md')
  assert.equal(service.getOutgoingLinks('A.md')[0]?.targetPath, 'B.md')
  assert.deepEqual(service.resolveLink('B', 'A.md'), {
    kind: 'resolved',
    path: 'B.md',
    via: 'relative',
    anchor: null,
  })

  await service.dispose()
  assert.equal(service.status.phase, 'disposed')
})

test('clears queries before ready and after dispose', async () => {
  const fs = new FakeFs()
  fs.add('A.md', '# A')
  const { service } = createService(fs, fs.root)
  assert.equal(service.listFiles().total, 0)
  assert.equal(service.getFile('A.md'), null)
  await service.start()
  await service.whenReady()
  await service.dispose()
  assert.equal(service.listFiles().total, 0)
  assert.equal(service.getMetadata('A.md'), null)
})

test('refresh picks up a changed file', async () => {
  const fs = new FakeFs()
  fs.add('A.md', '[[B]]')
  fs.add('B.md', '# B')
  const { service } = createService(fs, fs.root)
  await service.start()
  await service.whenReady()

  fs.add('A.md', '[[B]] #new', 'v2')
  await service.refresh(['A.md'])
  assert.deepEqual(service.getMetadata('A.md')?.tags, ['new'])
  assert.equal(service.status.revision, 2)

  await service.dispose()
})

test('keeps serving the old index when a new path is invalid', async () => {
  const fs = new FakeFs()
  fs.add('A.md', '# A')
  let configured = fs.root
  const ctx = new Context()
  ctx.provide('fs', fs.asFileSystem())
  ctx.provide('storageDomain', new FakeFacility() as unknown as DomainFacility)
  const config = makeConfig(fs.root) as unknown as {
    vaultPath: { get(): string }
  }
  config.vaultPath = { get: () => configured }
  const service = new VaultIndexServiceImpl(
    ctx as never,
    config as unknown as Config,
  )

  await service.start()
  await service.whenReady()
  configured = 'C:\\missing-vault'
  service.onConfigUpdate()
  await new Promise((resolve) => setTimeout(resolve, 20))

  assert.equal(service.status.ready, true)
  assert.equal(service.status.activePath, fs.root)
  assert.equal(service.status.configuredPath, 'C:\\missing-vault')
  assert.equal(service.status.configError?.code, 'VAULT_NOT_FOUND')
  assert.equal(service.listFiles().total, 1)
  await service.dispose()
})

test('reads text with metadata, links and a version token', async () => {
  const fs = new FakeFs()
  fs.add('A.md', '# Alpha\n\n#tag\n[[B]]')
  fs.add('B.md', '# Beta')
  const { service } = createService(fs, fs.root)
  await service.start()
  await service.whenReady()

  const content = await service.readFile('A.md')
  assert.equal(content.content, '# Alpha\n\n#tag\n[[B]]')
  assert.equal(content.version, 'v1')
  assert.deepEqual(content.metadata.tags, ['tag'])
  assert.equal(content.outgoing[0]?.targetPath, 'B.md')
  assert.equal(content.backlinks.length, 0)
  assert.equal(content.contentHash.length, 64)

  await service.dispose()
})

test('writes with a version guard and refreshes the index', async () => {
  const fs = new FakeFs()
  fs.add('A.md', '# Alpha')
  const { service } = createService(fs, fs.root)
  await service.start()
  await service.whenReady()
  const before = await service.readFile('A.md')

  const result = await service.writeFile('A.md', '# Alpha\n\n#new', {
    expectedVersion: before.version,
  })
  assert.equal(result.indexed, true)
  assert.equal(result.created, false)
  assert.deepEqual(service.getMetadata('A.md')?.tags, ['new'])
  assert.equal(service.status.revision, 2)

  await assert.rejects(
    service.writeFile('A.md', '# stale', { expectedVersion: 'v1' }),
    /已被修改/,
  )
  await assert.rejects(
    service.writeFile('A.md', '# no version'),
    /expectedVersion/,
  )
  await service.dispose()
})

test('creates a new file and refuses to overwrite it as a create', async () => {
  const fs = new FakeFs()
  const { service } = createService(fs, fs.root)
  await service.start()
  await service.whenReady()

  const created = await service.writeFile('New.md', '# New', { create: true })
  assert.equal(created.created, true)
  assert.equal(created.indexed, true)
  assert.equal(service.listFiles().total, 1)

  await assert.rejects(
    service.writeFile('New.md', '# Again', { create: true }),
    /已存在/,
  )
  await service.dispose()
})

test('blocks configured paths from index, read and write', async () => {
  const fs = new FakeFs()
  fs.add('Visible.md', '# Visible')
  fs.add('secret/Hidden.md', '# Hidden')
  const { service } = createService(fs, fs.root, ['secret'])
  await service.start()
  await service.whenReady()

  assert.equal(service.listFiles().total, 1)
  await assert.rejects(service.readFile('secret/Hidden.md'), /已被屏蔽/)
  await assert.rejects(
    service.writeFile('secret/Hidden.md', '# Edited', { expectedVersion: 'v1' }),
    /已被屏蔽/,
  )
  await service.dispose()
})

test('a changed cursor revision is rejected', async () => {
  const fs = new FakeFs()
  fs.add('A.md', '# A')
  fs.add('B.md', '# B')
  fs.add('C.md', '# C')
  const { service } = createService(fs, fs.root)
  await service.start()
  await service.whenReady()
  const page = service.listFiles({ limit: 1 })
  assert.ok(page.nextCursor)

  fs.add('C.md', '# C changed', 'v2')
  await service.refresh(['C.md'])
  assert.throws(
    () => service.listFiles({ cursor: page.nextCursor }),
    /游标失效/,
  )
  await service.dispose()
})
