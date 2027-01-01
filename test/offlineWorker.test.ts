import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { createOfflineWorker } from '../scripts/offlineWorker.ts'

test('offline worker caches the complete shell, keeps API requests untouched and cleans only its own old builds', async () => {
  const listeners = new Map<string, (event: any) => void>()
  const cached = new Map<string, string>()
  const scope = 'https://example.com/notes/'
  const removed: string[] = []
  let claimed = false
  runInNewContext(createOfflineWorker(['index.html', 'assets/main.js', 'assets/lazy.js'], 'new'), {
    URL,
    self: { registration: { scope }, clients: { claim: async () => { claimed = true } },
      addEventListener: (name: string, handler: (event: any) => void) => listeners.set(name, handler) },
    caches: {
      open: async () => ({
        addAll: async (urls: string[]) => urls.forEach(url => cached.set(url, url)),
        match: async (url: string) => cached.get(url),
      }),
      keys: async () => [`cnote-shell:${scope}:new`, 'unrelated', `cnote-shell:${scope}:v2:new`],
      delete: async (key: string) => { removed.push(key) },
    },
    fetch: () => { throw new Error('offline') },
  })
  let pending: Promise<unknown>
  listeners.get('install')!({ waitUntil: (work: Promise<unknown>) => { pending = work } })
  await pending!
  assert.equal(cached.size, 3)
  assert.ok(cached.has(scope))
  assert.ok(!cached.has(`${scope}index.html`))
  listeners.get('activate')!({ waitUntil: (work: Promise<unknown>) => { pending = work } })
  await pending!
  assert.deepEqual(removed, [`cnote-shell:${scope}:new`])
  assert.equal(claimed, true)
  for (const [url, mode, expected] of [
    [scope, 'navigate', scope],
    [`${scope}?vault=abc`, 'navigate', scope],
    [`${scope}index.html`, 'navigate', scope],
    [`${scope}assets/lazy.js`, 'cors', `${scope}assets/lazy.js`],
  ]) {
    listeners.get('fetch')!({ request: { method: 'GET', url, mode }, respondWith: (work: Promise<unknown>) => { pending = work } })
    assert.equal(await pending!, expected)
  }
  for (const url of ['https://api.github.com/repos/private', `${scope}api/private`, 'https://example.com/other/']) {
    listeners.get('fetch')!({ request: { method: 'GET', url, mode: 'cors' }, respondWith: () => assert.fail('must not cache API data') })
  }
})

test('PWA web app manifest and index.html satisfy standalone installability requirements', async () => {
  const { readFileSync } = await import('node:fs')
  const { resolve } = await import('node:path')
  const root = resolve(import.meta.dirname, '..')
  const html = readFileSync(resolve(root, 'index.html'), 'utf8')
  assert.match(html, /<link\s+rel="manifest"\s+href="\/manifest\.webmanifest"\s*\/>/)
  assert.match(html, /<meta\s+name="theme-color"\s+content="#[0-9a-fA-F]{6}"\s*\/>/)

  const manifest = JSON.parse(
    readFileSync(resolve(root, 'public/manifest.webmanifest'), 'utf8'),
  )
  assert.equal(manifest.name, 'Cnote')
  assert.equal(manifest.short_name, 'Cnote')
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.start_url, './')
  assert.equal(manifest.scope, './')

  const purposes = new Set<string>()
  for (const icon of manifest.icons) {
    assert.doesNotMatch(icon.purpose, /\s/, 'separate any and maskable icon entries')
    purposes.add(`${icon.sizes}:${icon.purpose}`)
    const iconPath = resolve(root, 'public', icon.src)
    const bytes = readFileSync(iconPath)
    if (icon.type === 'image/png') {
      assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
      const width = bytes.readUInt32BE(16)
      const height = bytes.readUInt32BE(20)
      assert.equal(`${width}x${height}`, icon.sizes)
    }
  }
  assert.ok(purposes.has('192x192:any'))
  assert.ok(purposes.has('512x512:any'))
  assert.ok(purposes.has('512x512:maskable'))
})
