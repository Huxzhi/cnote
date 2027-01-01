// Usage: node scripts/test-offline-browser.mjs <playwright-module> [chrome-executable]
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createServer, preview } from 'vite'

const { chromium } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : 'playwright')
const browser = await chromium.launch({ headless: true, ...(process.argv[3] ? { executablePath: process.argv[3] } : {}) })
let dev
let production
try {
  dev = await createServer({ server: { host: '127.0.0.1', port: 4174, strictPort: true } })
  await dev.listen()
  const providerPage = await browser.newPage()
  await providerPage.goto('http://127.0.0.1:4174')
  const result = await providerPage.evaluate(async () => {
    const { createRemoteProvider } = await import('/src/plugins/core/sync/remoteProvider.ts')
    const requests = []
    let failChild = false
    const collection = href => `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>`
    const file = href => `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>3</d:getcontentlength><d:getetag>v1</d:getetag></d:prop></d:propstat></d:response>`
    const provider = createRemoteProvider({ provider: 'webdav', endpoint: 'https://dav.example/vault/', rootPath: '', username: '', secret: '', authMode: 'basic' }, async (input, init) => {
      requests.push([String(input), init.headers.Depth])
      const child = String(input).endsWith('/nested/')
      if (child && failChild) return new Response('', { status: 503 })
      const xml = child
        ? collection('/vault/nested/') + collection('/vault/') + file('B.md')
        : collection('/vault/') + collection('/vault/nested/') + collection('/vault/nested/') + collection('https://other.example/vault/escape/') + file('/vault/A.md')
      return new Response(`<d:multistatus xmlns:d="DAV:">${xml}</d:multistatus>`, { status: 207 })
    })
    const files = await provider.listFiles()
    failChild = true
    let failure = ''
    try { await provider.listFiles() } catch (error) { failure = error.message }
    return { files, requests, failure }
  })
  assert.deepEqual(result.files.map(file => file.path), ['A.md', 'nested/B.md'])
  assert.equal(result.requests.length, 4)
  assert.ok(result.requests.every(([, depth]) => depth === '1'))
  assert.match(result.failure, /503/)
  await providerPage.close()
  await dev.close()
  dev = null

  production = await preview({
    preview: { host: '127.0.0.1', port: 4173, strictPort: true },
    plugins: [{
      name: 'cloudflare-pages-index-redirect',
      configurePreviewServer(server) {
        server.middlewares.use((request, response, next) => {
          if (request.url !== '/index.html') return next()
          response.writeHead(308, { Location: '/' })
          response.end()
        })
      },
    }],
  })
  const context = await browser.newContext()
  const page = await context.newPage()
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error.message))
  await page.goto('http://127.0.0.1:4173')
  await page.locator('.vault-gate__input').fill('OfflineTest')
  await page.locator('.vault-gate__create button').click()
  await page.locator('.file-tree__toolbar').waitFor()
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const managed = await root.getDirectoryHandle('cnote-vaults')
    const vault = await managed.getDirectoryHandle('OfflineTest')
    const file = await vault.getFileHandle('offline.md', { create: true })
    const writer = await file.createWritable()
    await writer.write('# Offline preview\n\nSaved in OPFS.')
    await writer.close()
    const image = await vault.getFileHandle('offline.svg', { create: true })
    const imageWriter = await image.createWritable()
    await imageWriter.write('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="blue"/></svg>')
    await imageWriter.close()
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('cnote-opfs-state', 2)
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        const tx = db.transaction('remote-file-catalogs', 'readwrite')
        tx.objectStore('remote-file-catalogs').put({ vaultKey: 'opfs:OfflineTest', providerId: 'test', updatedAt: Date.now(), entries: [{ path: 'remote.md', size: 3, revision: 'v1' }] })
        tx.oncomplete = () => { db.close(); resolve() }
        tx.onerror = () => reject(tx.error)
      }
    })
    await navigator.serviceWorker.ready
  })
  await context.setOffline(true)
  const reload = await page.reload()
  assert.ok(reload.fromServiceWorker())
  await page.locator('.file-tree__offline').waitFor()
  assert.match(await page.locator('.file-tree__offline').innerText(), /离线，展示上次同步目录/)
  assert.match(await page.locator('.file-tree__row[data-path="offline.md"]').innerText(), /已下载/)
  assert.match(await page.locator('.file-tree__row[data-path="remote.md"]').innerText(), /仅远端/)
  await page.getByLabel('只看已下载').check()
  assert.equal(await page.locator('.file-tree__row[data-path="remote.md"]').count(), 0)
  await page.locator('.file-tree__row[data-path="offline.md"]').click()
  await page.getByText('Saved in OPFS.', { exact: false }).first().waitFor()
  await page.locator('.file-tree__row[data-path="offline.svg"]').click()
  await page.waitForFunction(() => {
    const image = document.querySelector('.image-viewer__img')
    return image?.complete && image.naturalWidth === 16
  })
  await page.getByLabel('只看已下载').uncheck()
  await page.locator('.file-tree__row[data-path="remote.md"]').click()
  await page.getByText('此文件尚未下载，需要联网', { exact: false }).first().waitFor()
  // Launch from the manifest URL after all app windows have closed.
  const startUrl = await page.evaluate(async () => {
    const manifest = await fetch(document.querySelector('link[rel="manifest"]').href)
    return new URL((await manifest.json()).start_url, manifest.url).href
  })
  await page.close()
  const reopened = await context.newPage()
  reopened.on('pageerror', error => pageErrors.push(error.message))
  const launch = await reopened.goto(startUrl)
  assert.ok(launch.fromServiceWorker())
  await reopened.locator('.file-tree__row[data-path="offline.md"]').click()
  await reopened.getByText('Saved in OPFS.', { exact: false }).first().waitFor()
  assert.deepEqual(pageErrors, [])
  console.log('PASS: WebDAV traversal/failure, offline reload/new tab, file badges/filter, OPFS preview and remote-file error')
  await context.close()
} finally {
  await browser.close()
  await dev?.close()
  await new Promise(resolve => production ? production.httpServer.close(resolve) : resolve())
}
