import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'

const { chromium } = await import(pathToFileURL(process.argv[2]).href)
const server = await createServer({ server: { host: '127.0.0.1', port: 4186, strictPort: true } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
  const page = await browser.newPage()
  await page.goto('http://127.0.0.1:4186')
  await page.evaluate(async () => {
    const { FileView } = await import('/src/components/FileView.ts')
    const { ImageView } = await import('/src/plugins/core/image-viewer/imageViewer.ts')
    window.pendingLoads = new Map()
    const wait = path => new Promise((resolve, reject) => window.pendingLoads.set(path, { resolve, reject }))
    const leaf = {
      app: { vault: {
        on: () => () => {}, watchFile: () => () => {},
        getEntry: path => ({ stat: { availability: path === 'local.md' ? 'local' : 'remote' } }),
        readBinary: wait,
      } },
      canGoBack: () => false, canGoForward: () => false,
    }
    class TestView extends FileView {
      getViewType() { return 'test' }
      async onLoadFile(path) {
        const data = path === 'local.md' ? 'local content' : await wait(path)
        if (this.file === path) this.contentEl.textContent = data
      }
      onFileError(message) { this.contentEl.textContent = message }
    }
    window.testView = new TestView(leaf)
    window.imageView = new ImageView(leaf)
    document.body.replaceChildren(window.testView.containerEl, window.imageView.containerEl)
    window.testView.setState({ path: 'one.md' })
  })
  const status = page.locator('.file-view-download-status').first()
  await status.waitFor({ state: 'visible' })
  assert.equal(await status.textContent(), '正在下载中…')
  assert.equal(await page.evaluate(() => window.testView.contentEl.inert), true)
  await page.evaluate(() => window.pendingLoads.get('one.md').resolve('downloaded'))
  await status.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => window.testView.contentEl.textContent), 'downloaded')
  await page.evaluate(() => window.testView.setState({ path: 'two.md' }))
  await status.waitFor({ state: 'visible' })
  await page.evaluate(() => window.testView.setState({ path: 'three.md' }))
  await page.waitForFunction(() => window.pendingLoads.has('three.md'))
  await page.evaluate(() => window.pendingLoads.get('two.md').resolve('stale'))
  assert.equal(await status.isVisible(), true)
  await page.evaluate(() => window.pendingLoads.get('three.md').reject(new Error('此文件尚未下载，需要联网')))
  await status.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => window.testView.contentEl.textContent), '此文件尚未下载，需要联网')
  await page.evaluate(() => window.testView.setState({ path: 'local.md' }))
  await page.waitForFunction(() => window.testView.contentEl.textContent === 'local content')
  assert.equal(await status.isVisible(), false)
  await page.evaluate(() => window.imageView.setState({ path: 'image.png' }))
  const imageStatus = page.locator('.file-view-download-status').nth(1)
  await imageStatus.waitFor({ state: 'visible' })
  await page.evaluate(() => window.imageView.onClose())
  await imageStatus.waitFor({ state: 'hidden' })
  await page.evaluate(() => window.pendingLoads.get('image.png').resolve(new Uint8Array()))
  assert.equal(await imageStatus.isVisible(), false)
  console.log('PASS: remote loading, success, errors, local reads, navigation races and image close cleanup')
} finally {
  await browser?.close()
  await server.close()
}
