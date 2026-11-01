import assert from 'node:assert/strict'
import test from 'node:test'
import type { VaultIndexService } from '../src/api.ts'
import type { VaultHostContext } from '../src/context.ts'
import { registerVaultRoutes } from '../src/routes.ts'

interface Registered {
  path: string
  fetch: (request: Request) => Promise<Response>
}

function serviceStub() {
  return {
    status: { ready: true, phase: 'ready', fileCount: 1, linkCount: 0 },
    listFiles: () => ({
      items: [{ path: 'A.md', title: 'A', tags: [] }],
      nextCursor: null,
    }),
    getTags: () => [],
    getFile: (path: string) => ({
      path,
      title: 'A',
      tags: [],
      metadata: { title: 'A', aliases: [], tags: [], frontmatter: {}, headings: [], attachment: null },
      outgoing: [],
    }),
    readFile: async (path: string) => ({ path, content: '# A' }),
    readAsset: async (path: string) => ({
      path,
      version: 'v1',
      size: 3,
      mime: 'image/png',
      bytes: new Uint8Array([1, 2, 3]),
    }),
    writeFile: async (path: string, content: string) => ({
      path,
      content,
      indexed: true,
    }),
    resolveLink: (target: string) => ({ kind: 'missing', target }),
    refresh: async () => {},
  } as unknown as VaultIndexService
}

function setup() {
  const routes: Registered[] = []
  const ctx = {
    inject: (_deps: string[], callback: (ctx: unknown) => unknown) =>
      callback({
        get: () => ({
          fetch: {
            register: (route: Registered) => {
              routes.push(route)
              return () => {}
            },
          },
        }),
        effect: (body: () => unknown) => body(),
      }),
    effect: (body: () => unknown) => body(),
  } as unknown as VaultHostContext
  registerVaultRoutes(ctx, serviceStub())
  return routes
}

async function call(
  routes: Registered[],
  suffix: string,
  body: Record<string, unknown>,
): Promise<any> {
  const route = routes.find((item) => item.path.endsWith(suffix))
  assert.ok(route, `route ${suffix}`)
  const response = await route.fetch(
    new Request('http://local/api', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  )
  return response.json()
}

test('registers the expected routes', () => {
  const routes = setup()
  assert.deepEqual(
    routes.map((route) => route.path).sort(),
    [
      '/api/vault-index/asset',
      '/api/vault-index/file',
      '/api/vault-index/meta',
      '/api/vault-index/refresh',
      '/api/vault-index/resolve',
      '/api/vault-index/tree',
      '/api/vault-index/write',
    ],
  )
})

test('routes answer the ok/value envelope', async () => {
  const routes = setup()
  const tree = await call(routes, '/tree', {})
  assert.equal(tree.ok, true)
  assert.equal(tree.value.files.length, 1)

  const file = await call(routes, '/file', { path: 'A.md' })
  assert.equal(file.ok, true)
  assert.equal(file.value.content, '# A')

  const written = await call(routes, '/write', {
    path: 'A.md',
    content: '',
    expectedVersion: 'v1',
  })
  assert.equal(written.ok, true)
  assert.equal(written.value.indexed, true)
})

test('asset route serves raw bytes', async () => {
  const routes = setup()
  const asset = routes.find((item) => item.path.endsWith('/asset'))
  assert.ok(asset)
  const response = await asset.fetch(
    new Request('http://local/api/vault-index/asset?path=img.png', {
      method: 'GET',
    }),
  )
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'image/png')
  assert.equal((await response.arrayBuffer()).byteLength, 3)
})

test('routes keep errors machine-readable', async () => {
  const routes = setup()
  const file = routes.find((item) => item.path.endsWith('/file'))
  assert.ok(file)
  const response = await file.fetch(
    new Request('http://local/api', { method: 'POST', body: '{}' }),
  )
  const body = (await response.json()) as any
  assert.equal(body.ok, false)
  assert.equal(body.error.code, 'VAULT_IO_ERROR')
})
