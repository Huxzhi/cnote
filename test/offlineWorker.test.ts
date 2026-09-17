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
      keys: async () => [`cnote-shell:${scope}:old`, 'unrelated', `cnote-shell:${scope}:new`],
      delete: async (key: string) => { removed.push(key) },
    },
    fetch: () => { throw new Error('offline') },
  })
  let pending: Promise<unknown>
  listeners.get('install')!({ waitUntil: (work: Promise<unknown>) => { pending = work } })
  await pending!
  assert.equal(cached.size, 3)
  listeners.get('activate')!({ waitUntil: (work: Promise<unknown>) => { pending = work } })
  await pending!
  assert.deepEqual(removed, [`cnote-shell:${scope}:old`])
  assert.equal(claimed, true)
  for (const [url, mode, expected] of [
    [`${scope}?vault=abc`, 'navigate', `${scope}index.html`],
    [`${scope}assets/lazy.js`, 'cors', `${scope}assets/lazy.js`],
  ]) {
    listeners.get('fetch')!({ request: { method: 'GET', url, mode }, respondWith: (work: Promise<unknown>) => { pending = work } })
    assert.equal(await pending!, expected)
  }
  for (const url of ['https://api.github.com/repos/private', `${scope}api/private`, 'https://example.com/other/']) {
    listeners.get('fetch')!({ request: { method: 'GET', url, mode: 'cors' }, respondWith: () => assert.fail('must not cache API data') })
  }
})
