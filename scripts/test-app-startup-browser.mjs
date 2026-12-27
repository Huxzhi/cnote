import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'

const { chromium } = await import(pathToFileURL(process.argv[2]).href)
const server = await createServer({ server: { host: '127.0.0.1', port: 0 } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(server.resolvedUrls.local[0])
  await page.locator('.vault-gate__input').waitFor()
  await page.evaluate(async () => {
    const { MetadataCache } = await import('/src/metadata/metadataCache.ts')
    const rebuild = MetadataCache.prototype.rebuild
    window.rebuilds = 0
    MetadataCache.prototype.rebuild = function (...args) {
      window.rebuilds++
      return rebuild.apply(this, args)
    }
  })

  for (const enabled of [true, false]) {
    await page.evaluate(enabled => {
      window.rebuilds = 0
      localStorage.setItem('cnote:device-settings', JSON.stringify({ backgroundFileScanning: enabled }))
    }, enabled)
    await page.locator('.vault-gate__input').fill(enabled ? 'Startup' : 'ManualScan')
    await page.locator('.vault-gate__create button').click()
    await page.locator('.file-tree__toolbar').waitFor()
    await page.evaluate(() => window.cnoteApp.metadataCache.whenReady())
    assert.equal(await page.evaluate(() => window.rebuilds), 1)
    if (enabled) {
      await page.evaluate(() => window.cnoteApp.requestVaultSwitch())
      await page.locator('.vault-gate__input').waitFor()
    }
  }

  await page.evaluate(async () => {
    const app = window.cnoteApp
    const image = new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'wall.svg')
    await app.appearance.importBackgroundImage(image)
    await app.close()
    // Model a settings file replaced by sync between sessions.
    await app.adapter.write('.cnote/settings.json', JSON.stringify({ paragraphIndentSize: 2 }))
  })
  await page.reload()
  await page.locator('.file-tree__toolbar').waitFor()
  assert.deepEqual(await page.evaluate(() => window.cnoteApp.appearance.getBackgroundImages()), [
    { name: 'wall.svg', path: '.cnote/backgrounds/wall.svg' },
  ])
  assert.match(await page.evaluate(() => window.cnoteApp.appearance.getBackgroundImageUrl()), /^blob:/)
  assert.equal(await page.evaluate(() => window.cnoteApp.config.paragraphIndentSize), 2)

  await page.evaluate(() => window.cnoteApp.requestVaultSwitch())
  await page.locator('.vault-gate__input').waitFor()
  await page.evaluate(() => {
    window.showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle('local-fixture', { create: true })
  })
  await page.getByRole('button', { name: '选择新的本地文件夹' }).click()
  await page.locator('.file-tree__toolbar').waitFor()
  assert.equal(await page.evaluate(() => window.cnoteApp.startCondition), 'local')
  await page.addInitScript(() => {
    FileSystemHandle.prototype.queryPermission = async () => 'denied'
  })
  await page.reload()
  await page.locator('.vault-gate__input').waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS: single initial index, Vault switching, settings and appearance restore, permission fallback')
} finally {
  await browser?.close()
  await server.close()
}
