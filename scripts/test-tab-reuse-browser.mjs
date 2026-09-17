// Usage: node scripts/test-tab-reuse-browser.mjs <playwright-module> [chrome-executable]
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'

const { chromium } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : 'playwright')
const server = await createServer({ server: { host: '127.0.0.1', port: 4176, strictPort: true } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true, ...(process.argv[3] ? { executablePath: process.argv[3] } : {}) })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('http://127.0.0.1:4176')
  await page.locator('.vault-gate__input').fill('ReuseTest')
  await page.locator('.vault-gate__create button').click()
  await page.locator('.file-tree__toolbar').waitFor()
  await page.evaluate(async () => {
    const app = window.cnoteApp
    for (const name of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) await app.vault.write(`${name}.md`, `# Note ${name}\n\nBody ${name}`)
    const leaf = await app.workspace.openFile('a.md')
    window.firstLeafId = leaf.id
  })
  await page.waitForFunction(() => window.cnoteApp.workspace.getViewOfLeaf(window.firstLeafId)?.cm?.state.doc.toString().includes('Body a'))
  await page.evaluate(async () => {
    const view = window.cnoteApp.workspace.getViewOfLeaf(window.firstLeafId)
    window.firstEditor = view.cm
    window.firstView = view
    view.cm.dispatch({ changes: { from: view.cm.state.doc.length, insert: '\nSaved edit A' } })
    await view.save()
  })
  await page.locator('.file-tree__row[data-path="b.md"]').click()
  await page.waitForFunction(() => window.firstView.cm?.state.doc.toString().includes('Body b'))
  assert.deepEqual(await page.evaluate(() => ({
    sameView: window.cnoteApp.workspace.getViewOfLeaf(window.firstLeafId) === window.firstView,
    sameEditor: window.firstView.cm === window.firstEditor,
    dirty: window.firstView.isDirty(),
    path: window.firstView.file,
    count: window.cnoteApp.workspace.listLeaves().filter(leaf => leaf.view.type === 'markdown').length,
  })), { sameView: true, sameEditor: true, dirty: false, path: 'b.md', count: 1 })
  await page.evaluate(() => window.firstEditor.focus())
  await page.keyboard.press('Control+z')
  assert.equal(await page.evaluate(() => window.firstEditor.state.doc.toString()), '# Note b\n\nBody b')
  await page.evaluate(() => window.cnoteApp.workspace.setLeafPinned(window.firstLeafId, true))
  await page.locator('.file-tree__row[data-path="c.md"]').click()
  await page.waitForFunction(() => window.cnoteApp.workspace.activeLeaf?.getView()?.cm?.state.doc.toString().includes('Body c'))
  await page.evaluate(() => {
    window.dirtyView = window.cnoteApp.workspace.activeLeaf.getView()
    window.dirtyView.cm.dispatch({ changes: { from: window.dirtyView.cm.state.doc.length, insert: '\nUnsaved C' } })
  })
  await page.locator('.file-tree__row[data-path="d.md"]').click()
  await page.waitForFunction(() => window.cnoteApp.workspace.activeLeaf?.getView()?.cm?.state.doc.toString().includes('Body d'))
  assert.deepEqual(await page.evaluate(() => ({
    pinnedPath: window.firstView.file,
    dirtyPath: window.dirtyView.file,
    retained: window.dirtyView.cm.state.doc.toString().includes('Unsaved C'),
    count: window.cnoteApp.workspace.listLeaves().filter(leaf => leaf.view.type === 'markdown').length,
  })), { pinnedPath: 'b.md', dirtyPath: 'c.md', retained: true, count: 3 })
  await page.evaluate(async () => {
    window.otherSplit = window.cnoteApp.workspace.activeLeaf
    window.reusedSplit = await window.cnoteApp.workspace.openFile('e.md', 'split')
  })
  await page.waitForFunction(() => window.reusedSplit.getView()?.cm?.state.doc.toString().includes('Body e'))
  await page.locator('.file-tree__row[data-path="f.md"]').click()
  await page.waitForFunction(() => window.reusedSplit.getView()?.cm?.state.doc.toString().includes('Body f'))
  assert.equal(await page.evaluate(() => window.otherSplit.getViewState().state.path), 'd.md')
  await page.evaluate(async () => {
    window.sidebarLeaf = await window.cnoteApp.workspace.openFile('g.md', { region: 'right' })
  })
  await page.waitForFunction(() => window.sidebarLeaf.getView()?.cm?.state.doc.toString().includes('Body g'))
  await page.locator('.file-tree__row[data-path="a.md"]').click()
  await page.waitForFunction(() => window.sidebarLeaf.getView()?.cm?.state.doc.toString().includes('Body a'))
  assert.equal(await page.evaluate(() => window.reusedSplit.getViewState().state.path), 'f.md')
  assert.deepEqual(errors, [])
  console.log('PASS: visible splits/sidebars reuse clean CM6, reset undo, and retain pinned/unsaved tabs')
} finally {
  await browser?.close()
  await server.close()
}
