import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readPendingFileChanges } from '../src/vault/adapters/opfsState.ts'
import { SyncDownloadService } from '../src/plugins/core/sync/pullService.ts'
import type {
  RemoteFileEntry,
  RemoteFileSource,
} from '../src/plugins/core/sync/remoteProvider.ts'
import { createRemoteProvider } from '../src/plugins/core/sync/remoteProvider.ts'
import {
  validateSyncConfig,
} from '../src/plugins/core/sync/syncConfig.ts'
import {
  SyncConfigStore,
  SyncRevisionStore,
} from '../src/plugins/core/sync/syncStorage.ts'
import { TestOpfsVault } from './support/opfs.ts'

test('default remote fetch preserves the browser receiver for GitHub and WebDAV', async (t) => {
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async function (this: unknown, input: RequestInfo | URL) {
    assert.equal(this, globalThis, 'native Window.fetch requires the global receiver')
    requests.push(String(input))
    if (String(input).includes('/git/trees/')) {
      return Response.json({ truncated: false, tree: [
        { path: 'A.md', type: 'blob', sha: 'a', size: 3 },
      ] })
    }
    return new Response('# A')
  })
  const github = createRemoteProvider({
    provider: 'github', owner: 'owner', repository: 'notes', branch: 'main', rootPath: '', token: '',
  })
  assert.deepEqual(await github.listFiles(), [{ path: 'A.md', revision: 'a', size: 3 }])
  assert.equal(new TextDecoder().decode(await github.readFile('A.md')), '# A')
  const webdav = createRemoteProvider({
    provider: 'webdav', endpoint: 'https://dav.example.test/', rootPath: '',
    username: '', secret: '', authMode: 'basic',
  })
  assert.equal(new TextDecoder().decode(await webdav.readFile('A.md')), '# A')
  assert.equal(requests.length, 3)
})

test('GitHub errors distinguish rate limits, permissions and non-JSON responses', async () => {
  const cases = [
    { status: 403, message: 'API rate limit exceeded', headers: { 'x-ratelimit-remaining': '0', 'retry-after': '60' }, expected: /限流.*等待 60 秒/ },
    { status: 403, message: 'Resource not accessible by personal access token', expected: /Contents: Read-only/ },
    { status: 403, message: 'Forbidden', expected: /GitHub 拒绝访问.*Forbidden/ },
    { status: 401, message: 'Bad credentials', expected: /Token 无效或已过期/ },
    { status: 404, message: 'Not Found', expected: /仓库名、分支和文件路径/ },
    { status: 429, message: 'secondary rate limit', expected: /限流/ },
    { status: 502, message: null, expected: /HTTP 502/ },
  ]
  for (const item of cases) {
    const provider = createRemoteProvider({
      provider: 'github', owner: 'owner', repository: 'notes', branch: 'main', rootPath: '', token: '',
    }, async () => item.message === null
      ? new Response('<html>Bad Gateway</html>', { status: item.status })
      : Response.json({ message: item.message }, { status: item.status, headers: item.headers }))
    await assert.rejects(provider.listFiles(), item.expected)
    await assert.rejects(provider.readFile('A.md'), item.expected)
  }
})

test('sync credentials are device-local and isolated by OPFS Vault cache key', async () => {
  const first = new SyncConfigStore(`opfs:first-${Date.now()}`)
  const second = new SyncConfigStore(`opfs:second-${Date.now()}`)
  await first.save({
    provider: 'github',
    owner: 'owner',
    repository: 'notes',
    branch: 'main',
    rootPath: 'vault',
    token: 'secret',
  })
  assert.equal((await first.load()).provider, 'github')
  assert.deepEqual(await second.load(), { provider: 'none' })
  assert.throws(() => validateSyncConfig({ provider: 'none' }), /尚未配置/)
})

class MemoryRemote implements RemoteFileSource {
  readonly id = 'memory:remote'
  readonly readOnly = true
  reads: string[] = []
  entries: RemoteFileEntry[]
  files: Map<string, Uint8Array>

  constructor(seed: Record<string, { content: string; revision: string }>) {
    this.files = new Map(Object.entries(seed).map(([path, value]) => [
      path,
      new TextEncoder().encode(value.content),
    ]))
    this.entries = Object.entries(seed).map(([path, value]) => ({
      path,
      size: this.files.get(path).byteLength,
      revision: value.revision,
    }))
  }

  async listFiles(): Promise<RemoteFileEntry[]> {
    return this.entries
  }

  async readFile(path: string): Promise<Uint8Array> {
    this.reads.push(path)
    return Uint8Array.from(this.files.get(path))
  }
}

test('GitHub truncated trees fall back to complete subtrees and preserve root filtering', async () => {
  const requests: string[] = []
  const provider = createRemoteProvider({
    provider: 'github', owner: 'owner', repository: 'notes', branch: 'main', rootPath: 'vault', token: '',
  }, async (input) => {
    const url = String(input)
    requests.push(url)
    const tree = url.endsWith('/main')
      ? [{ path: 'vault', type: 'tree', sha: 'root' }, { path: 'outside', type: 'tree', sha: 'ignored' }]
      : url.endsWith('/root')
        ? [{ path: 'A.md', type: 'blob', sha: 'a', size: 3 }, { path: 'nested', type: 'tree', sha: 'child' }]
        : [{ path: 'B.md', type: 'blob', sha: 'b', size: 4 }]
    return Response.json({ truncated: url.includes('?recursive=1'), tree })
  })
  assert.deepEqual(await provider.listFiles(), [
    { path: 'A.md', revision: 'a', size: 3 },
    { path: 'nested/B.md', revision: 'b', size: 4 },
  ])
  assert.equal(requests.length, 4)
  assert.ok(!requests.some(url => url.endsWith('/ignored')))
})

test('sync download updates changed remote files without deleting local-only files', async () => {
  const vault = new TestOpfsVault({ 'local.md': '# Local' })
  const remote = new MemoryRemote({
    'Notes/A.md': { content: '# A', revision: 'a-1' },
    '.cnote/settings.json': { content: '{}', revision: 'settings-1' },
  })
  const service = new SyncDownloadService(vault)

  const first = await service.download(remote)
  assert.equal(first.downloaded, 1)
  assert.equal((await vault.stat('Notes/A.md'))?.availability, 'remote')
  assert.equal(await vault.localStat('Notes/A.md'), null)
  assert.equal(await vault.read('Notes/A.md'), '# A')
  assert.equal(await vault.read('local.md'), '# Local')

  remote.reads.length = 0
  const unchanged = await service.download(remote)
  assert.equal(unchanged.downloaded, 0)
  assert.equal(unchanged.skipped, 2)
  assert.deepEqual(remote.reads, [])

  remote.entries = remote.entries.map((entry) =>
    entry.path === 'Notes/A.md' ? { ...entry, revision: 'a-2' } : entry)
  const changed = await service.download(remote)
  assert.equal(changed.downloaded, 1)
  assert.deepEqual(remote.reads, ['Notes/A.md'])
})

test('sync download preserves first-contact local conflicts', async () => {
  const vault = new TestOpfsVault({ 'same.md': '# Local' })
  const remote = new MemoryRemote({
    'same.md': { content: '# Remote', revision: 'remote-1' },
  })
  const service = new SyncDownloadService(vault)

  const first = await service.download(remote)
  assert.deepEqual(first.conflicts, ['same.md'])
  assert.equal(await vault.read('same.md'), '# Local')
  assert.deepEqual(remote.reads, [])
})

test('sync download preserves local edits when the remote revision also changed', async () => {
  const vault = new TestOpfsVault()
  const remote = new MemoryRemote({
    'same.md': { content: '# Remote 1', revision: 'remote-1' },
  })
  const service = new SyncDownloadService(vault)
  await service.download(remote)
  await vault.write('same.md', '# Local edit')
  const changedBytes = new TextEncoder().encode('# Remote 2')
  remote.files.set('same.md', changedBytes)
  remote.entries = [{
    path: 'same.md',
    size: changedBytes.byteLength,
    revision: 'remote-2',
  }]
  remote.reads.length = 0

  const result = await service.download(remote)
  assert.deepEqual(result.conflicts, ['same.md'])
  assert.equal(await vault.read('same.md'), '# Local edit')
  assert.deepEqual(remote.reads, [])
  const state = (await new SyncRevisionStore(vault.cacheKey).read()).get(
    'same.md',
  )
  assert.equal(state?.base?.remote, 'remote-1')
  assert.equal(state?.remote, 'remote-2')
  assert.notEqual(state?.local, state?.base?.local)
})

test('OPFS lazy downloads do not create pending local changes', async () => {
  const vault = new TestOpfsVault()
  const remote = new MemoryRemote({
    'lazy.md': { content: '# Lazy', revision: 'lazy-1' },
  })
  vault.setRemoteSource(remote)
  await vault.refreshRemoteFiles()

  assert.equal((await vault.stat('lazy.md'))?.availability, 'remote')
  assert.equal(await vault.localStat('lazy.md'), null)
  assert.equal(await vault.read('lazy.md'), '# Lazy')
  assert.deepEqual(remote.reads, ['lazy.md'])
  assert.deepEqual(await readPendingFileChanges(vault.cacheKey), [])

  await vault.write('lazy.md', '# Edited')
  assert.deepEqual(
    (await readPendingFileChanges(vault.cacheKey)).map((record) => [
      record.path,
      record.operation,
    ]),
    [['lazy.md', 'set']],
  )
})

test('GitHub provider lists a configured repository subtree and downloads raw bytes', async () => {
  const requests: string[] = []
  const provider = createRemoteProvider({
    provider: 'github',
    owner: 'owner',
    repository: 'notes',
    branch: 'main',
    rootPath: 'vault',
    token: 'secret',
  }, async (input) => {
    const url = String(input)
    requests.push(url)
    if (url.includes('/git/trees/')) {
      return new Response(JSON.stringify({
        truncated: false,
        tree: [
          { path: 'outside.md', type: 'blob', size: 1, sha: 'outside' },
          { path: 'vault/A.md', type: 'blob', size: 3, sha: 'sha-a' },
        ],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response(new TextEncoder().encode('# A'), { status: 200 })
  })

  assert.deepEqual(await provider.listFiles(), [{
    path: 'A.md',
    size: 3,
    revision: 'sha-a',
  }])
  assert.equal(new TextDecoder().decode(await provider.readFile('A.md')), '# A')
  assert.match(requests[1], /\/contents\/vault\/A\.md\?ref=main$/)
})
