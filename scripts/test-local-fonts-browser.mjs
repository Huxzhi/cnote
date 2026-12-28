// Usage: node scripts/test-local-fonts-browser.mjs <playwright-module> [chrome-executable]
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
  // A deterministic list keeps tests independent of the machine's installed fonts.
  await page.addInitScript(() => {
    window.fontRequests = 0
    window.queryLocalFonts = async () => {
      window.fontRequests++
      if (window.fontRequests === 1) throw new DOMException('Denied', 'NotAllowedError')
      return ['Test UI', 'Test Body', 'Unused', 'Test UI'].map(family => ({ family }))
    }
  })
  await page.goto(server.resolvedUrls.local[0])
  await page.locator('.vault-gate__input').fill('LocalFonts')
  await page.locator('.vault-gate__create button').click()
  await page.locator('.file-tree__toolbar').waitFor()
  await page.evaluate(async () => {
    const app = window.cnoteApp
    await app.vault.write('Inner.md', 'Embedded text')
    await app.vault.write('Outer.md', 'Main text\n\n![[Inner]]\n\n```js\nlet n = 1\n```')
    await app.metadataCache.whenSettled()
    await app.workspace.openFile('Outer.md')
  })

  const button = name => page.getByRole('button', { name, exact: true })
  const ui = page.getByLabel('界面字体', { exact: true })
  const body = page.getByLabel('正文字体', { exact: true })
  const font = locator => locator.evaluate(el => getComputedStyle(el).fontFamily)
  const workspace = page.locator('.workspace')
  const main = page.getByText('Main text', { exact: true })
  const embedded = page.getByText('Embedded text', { exact: true })
  const code = page.locator('.cm-fenced-code-line').filter({ hasText: 'let n' })
  const defaultUI = await font(workspace)
  const defaultBody = await font(main)
  await embedded.waitFor()
  await button('设置').click()
  assert.equal(await page.evaluate(() => window.fontRequests), 0)
  await button('读取本机字体').click()
  assert.match(await page.locator('.settings-fonts [role=status]').innerText(), /权限/)
  await body.fill('Manual Font')
  assert.match(await font(main), /^"Manual Font"/)
  await button('恢复默认正文字体').click()
  await button('读取本机字体').click()
  for (const field of [ui, body]) {
    const families = await field.evaluate(el => Array.from(el.list.options, option => option.value))
    assert.deepEqual(families, ['Test Body', 'Test UI', 'Unused'])
  }
  await ui.fill('Test UI')
  assert.match(await font(workspace), /^"Test UI"/)
  assert.equal(await font(main), defaultBody)
  await body.fill('Test Body')
  assert.match(await font(main), /^"Test Body"/)
  assert.match(await font(embedded), /^"Test Body"/)
  assert.equal(await font(code), defaultBody)
  assert.doesNotMatch(await page.evaluate(() => localStorage.getItem('cnote:device-settings')), /Unused/)
  await page.locator('.settings-content select').first().selectOption('light')
  assert.match(await font(main), /^"Test Body"/)
  assert.equal(await page.evaluate(() => window.fontRequests), 2)
  await page.keyboard.press('Escape')
  await page.evaluate(async () => {
    const { workspace } = window.cnoteApp
    await workspace.activeLeaf.setPreview(true)
    await workspace.save()
  })
  await page.locator('.cm-content[contenteditable="false"]').filter({ has: main }).waitFor()
  assert.match(await font(main), /^"Test Body"/)

  await page.reload()
  await page.locator('.file-tree__toolbar').waitFor()
  assert.match(await font(workspace), /^"Test UI"/)
  assert.match(await font(main), /^"Test Body"/)
  await button('设置').click()
  assert.equal(await page.evaluate(() => window.fontRequests), 0)
  await button('恢复默认界面字体').click()
  await button('恢复默认正文字体').click()
  assert.equal(await font(workspace), defaultUI)
  assert.equal(await font(main), defaultBody)
  await page.keyboard.press('Escape')

  await page.evaluate(() => { window.queryLocalFonts = undefined })
  await button('设置').click()
  assert.ok(await button('读取本机字体').isDisabled())
  await body.fill('Manual Font')
  assert.match(await font(main), /^"Manual Font"/)

  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'cnote:device-settings') throw new DOMException('Full', 'QuotaExceededError')
      return setItem.call(this, key, value)
    }
  })
  await body.fill('Session Font')
  await ui.fill('Session UI')
  assert.match(await font(main), /^"Session Font"/)
  assert.match(await font(workspace), /^"Session UI"/)
  assert.equal(await page.locator('.notice').filter({ hasText: '无法保存本机设置' }).count(), 1)
  assert.deepEqual(errors, [])
  console.log('PASS: opt-in font list, Markdown, embeds, preview, theme, reload, reset, manual entry and full storage')
} finally {
  await browser?.close()
  await server.close()
}
