// node scripts/test-webdav-direct-browser.mjs <playwright-module> [chrome-executable] [--openlist]
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'

const { chromium } = await import(pathToFileURL(process.argv[2]).href)
const openList = process.argv.includes('--openlist')
const files = new Map()
const folders = new Set(['', 'empty', '.cnote'])
const log = []
let version = 0
const save = (path, data) => files.set(path, { data: Buffer.from(data), tag: `"v${++version}"` })
save('远程.md', 'Remote note')
save('conflict.md', 'Other device')
save('.cnote/settings.json', 'not shared')
let available = true
const dav = async (req, res) => {
  const path = decodeURIComponent(req.url.slice('/dav/'.length)).replace(/\/$/, '')
  const reply = (code, body = '') => { res.statusCode = code; res.end(body) }
  const file = files.get(path)
  log.push([req.method, path, req.headers['if-match'], req.headers['if-none-match']])
  if (!available) return reply(503)
  if (req.headers.authorization !== 'Basic ' + Buffer.from('test:secret').toString('base64')) return reply(401)
  if (req.method === 'PROPFIND') {
    if (!folders.has(path)) return reply(404)
    const items = []
    for (const key of [...folders, ...files.keys()]) {
      if (key !== path && (key.slice(0, Math.max(0, key.lastIndexOf('/'))) !== path || !key)) continue
      const value = files.get(key)
      const props = value
        ? `<d:resourcetype/><d:getcontentlength>${value.data.length}</d:getcontentlength>${openList ? '' : '<d:getetag>' + value.tag + '</d:getetag>'}`
        : '<d:resourcetype><d:collection/></d:resourcetype>'
      items.push(`<d:response><d:href>/dav/${key.split('/').map(encodeURIComponent).join('/')}${value || !key ? '' : '/'}</d:href><d:propstat><d:prop>${props}</d:prop></d:propstat></d:response>`)
    }
    return reply(207, `<d:multistatus xmlns:d="DAV:">${items.join('')}</d:multistatus>`)
  }
  if (req.method === 'MKCOL') { folders.add(path); return reply(201) }
  if (req.headers['if-match'] && req.headers['if-match'] !== file?.tag) return reply(412)
  if (req.method === 'GET') {
    if (!file) return reply(404)
    if (!openList) res.setHeader('ETag', file.tag)
    return reply(200, file.data)
  }
  if (req.method === 'DELETE' && req.headers['if-match']) { files.delete(path); return reply(204) }
  if (req.method !== 'PUT') return reply(405)
  if (!openList && (file ? !req.headers['if-match'] : req.headers['if-none-match'] !== '*')) return reply(412)
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  save(path, Buffer.concat(chunks))
  if (!openList) res.setHeader('ETag', files.get(path).tag)
  return reply(file ? 204 : 201)
}

const server = await createServer({
  server: { host: '127.0.0.1', port: 4193, strictPort: true },
  plugins: [{ name: 'mock-dav', configureServer(server) {
    server.middlewares.use((req, res, next) => req.url.startsWith('/dav/') ? dav(req, res) : next())
  } }],
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
  const context = await browser.newContext()
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const until = async (check, message) => {
    for (let i = 0; i < 150; i++) {
      if (await check()) return
      await delay(100)
    }
    throw new Error(`${message} ${JSON.stringify({ errors, requests: log.slice(-6), text: (await page.locator('body').innerText()).slice(-450) })}`)
  }
  const url = server.resolvedUrls.local[0]
  await page.goto(url)
  await page.locator('.vault-gate__input').fill('Webdav')
  await page.locator('.vault-gate__create button').click()
  await page.locator('.file-tree__toolbar').waitFor()
  await page.evaluate(async () => {
    const app = window.cnoteApp
    await app.vault.write('conflict.md', 'Local copy')
    await app.vault.write('example.md', 'My example')
    const tab = app.settings.listSettingTabs().find(tab => tab.id === 'sync')
    tab.display()
    document.body.append(tab.containerEl)
    tab.containerEl.style.cssText = 'position:fixed;inset:0;background:white;z-index:9999;overflow:auto'
  })
  const tab = page.locator('body > .settings-tab')
  await tab.locator('select').first().selectOption(openList ? 'webdav-openlist' : 'webdav-direct')
  const inputs = tab.locator('input')
  await inputs.nth(0).fill(url + 'dav/')
  await inputs.nth(2).fill('test')
  await inputs.nth(3).fill('bad-password')
  assert.equal(log.length, 0)
  await tab.getByRole('button', { name: '连接并同步' }).click()
  await page.getByText(/WebDAV 连接失败.*401/).waitFor()
  assert.equal(await page.evaluate(() => window.cnoteApp.adapter.getRemoteSource()), null)
  await inputs.nth(3).fill('secret')
  await tab.getByRole('button', { name: '连接并同步' }).click()
  await until(() => files.has('Home.md') && files.has('example.md'), 'bootstrap')
  await tab.getByText(/冲突 1/).waitFor()
  assert.equal(files.get('conflict.md').data.toString(), 'Other device')
  assert.ok(!log.some(([, path]) => path.startsWith('.cnote')))
  assert.ok(!log.some(([method, path]) => method === 'GET' && path === '远程.md'))
  await page.evaluate(async () => {
    const app = window.cnoteApp
    const tab = app.settings.listSettingTabs().find(tab => tab.id === 'sync')
    tab.hide()
    tab.containerEl.remove()
    await app.workspace.openFile('远程.md')
  })
  const editor = page.locator('.cm-content:visible').filter({ hasText: 'Remote note' }).first()
  await editor.click()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText(' edited')
  await until(() => files.get('远程.md').data.toString().includes(' edited'), 'autosave')
  if (!openList) assert.ok(log.some(([method,path,match]) => method === 'PUT' && path === '远程.md' && match === '"v1"'))
  await until(() => page.evaluate(async () => {
    const { readPendingFileChanges } = await import('/src/vault/adapters/opfsState.ts')
    return !(await readPendingFileChanges(window.cnoteApp.vault.cacheKey)).some(item => item.path === '远程.md')
  }), 'remote confirmation')
  await context.setOffline(true)
  await page.evaluate(() => window.cnoteApp.vault.write('远程.md', 'Offline copy'))
  await delay(650)
  assert.notEqual(files.get('远程.md').data.toString(), 'Offline copy')
  available = false
  await context.setOffline(false)
  await page.reload()
  await page.locator('.file-tree__toolbar').waitFor()
  assert.equal(await page.evaluate(() => window.cnoteApp.vault.read('远程.md')), 'Offline copy')
  available = true
  await context.setOffline(true)
  await context.setOffline(false)
  await until(() => files.get('远程.md').data.toString() === 'Offline copy', 'reconnect')
  save('远程.md', 'New external edit')
  await page.evaluate(() => window.cnoteApp.vault.write('远程.md', 'My new version'))
  if (openList) {
    await until(() => page.evaluate(() => document.body.innerText.includes('2 个冲突')), 'content conflict')
    assert.ok(log.every(([, , match, none]) => !match && !none))
    assert.equal(log.filter(([method, path]) => method === 'PUT' && path === '远程.md').length, 2)
  } else {
    await until(() => log.filter(([method, path]) => method === 'PUT' && path === '远程.md').length >= 3, 'ETag collision')
  }
  assert.equal(files.get('远程.md').data.toString(), 'New external edit')
  assert.equal(await page.evaluate(() => window.cnoteApp.vault.read('远程.md')), 'My new version')
  await page.evaluate(() => {
    const tab = window.cnoteApp.settings.listSettingTabs().find(tab => tab.id === 'sync')
    tab.display()
    document.body.append(tab.containerEl)
  })
  await tab.locator('select').first().selectOption('webdav')
  await tab.getByText('拉取模式 · 本地修改不会上传').waitFor({ state: 'attached' })
  await page.evaluate(() => window.cnoteApp.vault.write('example.md', 'Remain local'))
  await delay(750)
  assert.equal(files.get('example.md').data.toString(), 'My example')
  assert.deepEqual(errors, [])
  console.log('PASS', openList ? 'OpenList (no ETag)' : 'WebDAV', 'activation, demo migration, lazy read, editor autosave, offline reopen, retry, conflict and pull-only switch')
} finally { await browser?.close(); await server.close() }
