// Usage: node scripts/test-web-links-browser.mjs <playwright-module> [chrome-executable]
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'

const { chromium } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : 'playwright')
const server = await createServer({ server: { host: '127.0.0.1', port: 4175, strictPort: true } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true, ...(process.argv[3] ? { executablePath: process.argv[3] } : {}) })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('http://127.0.0.1:4175')
  await page.locator('.vault-gate').waitFor()
  const doc = 'https://example.com/test。\n\nwww.example.org\n\n[Website](https://example.net/path)\n\n`https://code.example`\n\n[Bad](javascript:alert)'
  for (const previewOnly of [false, true]) {
    await page.evaluate(async ({ doc, previewOnly }) => {
      const { mountWebLinkEditor } = await import('/test/support/webLinkBrowser.ts')
      window.linkTestView?.destroy()
      const parent = document.createElement('div')
      document.body.replaceChildren(parent)
      window.linkTestOpened = []
      window.open = (...args) => { window.linkTestOpened.push(args); return null }
      window.linkTestView = mountWebLinkEditor(parent, doc, previewOnly)
    }, { doc, previewOnly })
    await page.locator('a.cm-web-link').first().waitFor()
    assert.equal(await page.locator('a.cm-web-link').count(), 3)
    for (const href of ['https://example.com/test', 'https://www.example.org/', 'https://example.net/path']) {
      await page.locator(`a.cm-web-link[href="${href}"]`).click()
      const last = await page.evaluate(() => window.linkTestOpened.at(-1))
      assert.deepEqual(last, [href, '_blank', 'noopener,noreferrer'])
    }
    assert.equal(await page.evaluate(() => window.linkTestView.state.doc.toString()), doc)
    await page.evaluate(() => window.linkTestView.dispatch({ changes: { from: 0, to: window.linkTestView.state.doc.length, insert: 'Plain text' } }))
    assert.equal(await page.locator('a.cm-web-link').count(), 0)
  }
  assert.deepEqual(errors, [])
  console.log('PASS: editing/preview links navigate safely, skip code/unsafe targets, and update after edits')
} finally {
  await browser?.close()
  await server.close()
}
