import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'
const { chromium } = await import(pathToFileURL(process.argv[2]).href)
const server = await createServer({ server: { host: '127.0.0.1', port: 4189, strictPort: true } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
  const page = await browser.newPage()
  let fail = true
  const requests = []
  const notes = { 'Home.md': '# Demo Home\n\n[[Project]]', 'Project.md': '---\ntype: project\nstatus: active\ntags: [demo]\n---\n# Project' }
  await page.route('https://api.github.com/**', async route => {
    const request = route.request()
    assert.equal(request.headers().authorization, undefined)
    const url = new URL(request.url())
    requests.push(url.pathname)
    const headers = { 'access-control-allow-origin': '*' }
    if (fail) {
      await route.fulfill({ status: 403, headers: { ...headers, 'x-ratelimit-remaining': '0' },
        contentType: 'application/json', body: JSON.stringify({ message: 'API rate limit exceeded' }) })
    } else if (url.pathname.includes('/git/trees/')) {
      await route.fulfill({ headers, contentType: 'application/json', body: JSON.stringify({
        truncated: false, tree: Object.entries(notes).map(([path, body]) => ({
          path: `vault/${path}`, type: 'blob', sha: path, size: Buffer.byteLength(body),
        })),
      }) })
    } else {
      const name = decodeURIComponent(url.pathname.split('/').at(-1))
      assert.ok(notes[name])
      await route.fulfill({ headers, body: notes[name] })
    }
  })
  await page.goto('http://127.0.0.1:4189')
  await page.getByRole('button', { name: '体验示例笔记库', exact: true }).click()
  await page.locator('.vault-gate__demo [role="status"]').filter({ hasText: '限流' }).waitFor()
  fail = false
  await page.getByRole('button', { name: '重试加载示例', exact: true }).click()
  await page.waitForFunction(() => window.cnoteApp?.workspace?.activeLeaf?.getView()?.file === 'Home.md')
  const result = await page.evaluate(async () => {
    const app = window.cnoteApp
    const { listManagedVaults } = await import('/src/vault/adapters/opfs.ts')
    return {
      initialized: app.metadataCache.initialized,
      linked: app.metadataCache.resolveLink('Project').kind,
      downloaded: app.vault.isFileDownloaded('Project.md'),
      config: app.getPluginApi('sync').getConfig(),
      copies: (await listManagedVaults()).filter(v => v.name.startsWith('Cnote 示例')).length,
    }
  })
  assert.equal(result.initialized, true)
  assert.equal(result.linked, 'resolved')
  assert.equal(result.downloaded, true)
  assert.equal(result.config.repository, 'cnote-demo-vault')
  assert.equal(result.config.token, '')
  assert.equal(result.copies, 1)
  assert.equal(requests.filter(path => path.includes('/contents/')).length, 2)
  console.log('PASS: one-click demo, anonymous sync, rate-limit retry, single copy, downloaded metadata and Home navigation')
} finally { await browser?.close(); await server.close() }
