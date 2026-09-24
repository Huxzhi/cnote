import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'
const { chromium } = await import(pathToFileURL(process.argv[2]).href)
const server = await createServer({ server: { host: '127.0.0.1', port: 4187, strictPort: true } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto('http://127.0.0.1:4187')
  await page.locator('.vault-gate__input').fill('MountTest')
  await page.locator('.vault-gate__create button').click()
  await page.locator('.file-tree__toolbar').waitFor()
  await page.evaluate(async () => {
    // Isolate view lifecycle from asynchronous recent-file persistence.
    await window.cnoteApp.pluginManager.disable('recent-files')
    const { FileView } = await import('/src/components/FileView.ts')
    class FrameView extends FileView {
      getViewType() { return 'frame-test' }
      onLoadFile() {
        const frame = document.createElement('iframe')
        frame.srcdoc = '<input value="initial">'
        frame.onload = () => window.frameLoads++
        this.contentEl.appendChild(frame)
        window.testFrame = frame
      }
    }
    window.frameLoads = 0
    const ws = window.cnoteApp.workspace
    ws.registerView('frame-test', leaf => new FrameView(leaf))
    window.frameId = ws.createLeaf({ type: 'frame-test', title: 'Frame', state: { path: 'frame.test' } })
    ws.setActiveLeaf(window.frameId)
  })
  await page.waitForFunction(() => window.frameLoads === 1)
  await page.evaluate(async () => {
    window.testFrame.contentDocument.querySelector('input').value = 'preserved'
    const app = window.cnoteApp
    window.originalView = app.workspace.getViewOfLeaf(window.frameId)
    app.workspace.setViewCacheLimit(0)
    await app.vault.write('note.md', '# Note')
    window.mdLeaf = await app.workspace.openFile('note.md', true)
  })
  await page.waitForFunction(() => window.mdLeaf.getView()?.cm)
  assert.equal(await page.evaluate(() => window.testFrame.isConnected), true)
  assert.equal(await page.evaluate(() => window.testFrame.closest('.workspace-leaf-content').hidden), true)
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => window.cnoteApp.workspace.setActiveLeaf(window.frameId))
    await page.evaluate(() => window.cnoteApp.workspace.setActiveLeaf(window.mdLeaf.id))
  }
  await page.evaluate(() => window.cnoteApp.workspace.setActiveLeaf(window.frameId))
  assert.deepEqual(await page.evaluate(() => ({
    loads: window.frameLoads,
    value: window.testFrame.contentDocument.querySelector('input').value,
    sameView: window.cnoteApp.workspace.getViewOfLeaf(window.frameId) === window.originalView,
    hidden: window.testFrame.closest('.workspace-leaf-content').hidden,
  })), { loads: 1, value: 'preserved', sameView: true, hidden: false })
  assert.deepEqual(errors, [])
  await page.evaluate(() => {
    const ws = window.cnoteApp.workspace
    for (let i = 0; i < 18; i++) ws.createLeaf({ type: 'placeholder', title: `Long tab title ${i}` })
    ws.setActiveLeaf(window.frameId)
    window.savedTab = document.querySelector(`.pane-tabs__tab[data-leaf-id="${window.frameId}"]`)
    window.savedStrip = window.savedTab.parentElement
    window.savedBar = window.savedStrip.parentElement
    window.savedStrip.scrollLeft = 250
    window.savedScroll = window.savedStrip.scrollLeft
    window.savedTab.focus({ preventScroll: true })
  })
  await page.evaluate(() => window.cnoteApp.workspace.setActiveLeaf(window.mdLeaf.id))
  assert.deepEqual(await page.evaluate(() => ({
    tab: document.querySelector(`.pane-tabs__tab[data-leaf-id="${window.frameId}"]`) === window.savedTab,
    strip: window.savedStrip.isConnected && window.savedStrip.parentElement === window.savedBar,
    scroll: window.savedStrip.scrollLeft === window.savedScroll && window.savedScroll > 0,
    focus: document.activeElement === window.savedTab,
    selected: window.savedTab.getAttribute('aria-selected'),
  })), { tab: true, strip: true, scroll: true, focus: true, selected: 'false' })
  console.log('PASS: tab switching preserves iframe document, DOM connection and file view even at cache limit zero')
  console.log('PASS: overflowing tab bar retains nodes, horizontal scroll and keyboard focus')
} finally { await browser?.close(); await server.close() }
