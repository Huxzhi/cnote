import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'
const { chromium } = await import(pathToFileURL(process.argv[2]).href)
const server = await createServer({ server: { host: '127.0.0.1', port: 4190, strictPort: true } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] })
  const page = await context.newPage()
  await page.goto('http://127.0.0.1:4190')
  await page.locator('.vault-gate__input').fill('PlainCopyTest')
  await page.locator('.vault-gate__create button').click()
  await page.locator('.file-tree__toolbar').waitFor()
  await page.evaluate(async () => {
    const app = window.cnoteApp
    await app.vault.write('Test.md', '# Title\n\n**Bold** and [[Note|Alias]]')
    await app.workspace.openFile('Test.md')
  })
  await page.waitForFunction(() => window.cnoteApp.workspace.activeLeaf?.getView()?.cm?.state.doc.toString().includes('Bold'))
  await page.evaluate(() => {
    const cm = window.cnoteApp.workspace.activeLeaf.getView().cm
    cm.dispatch({ selection: { anchor: 0, head: cm.state.doc.length } })
    cm.focus()
  })
  await page.locator('.cm-content').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '复制预览文本', exact: true }).click()
  assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n'), 'Title\n\nBold and Alias')
  for (const prefix of ['- - ', '- = ', '- ~ ']) {
    await page.evaluate(prefix => {
      const cm = window.cnoteApp.workspace.activeLeaf.getView().cm
      cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: `${prefix}内容` }, selection: { anchor: prefix.length + 2 } })
      cm.focus()
    }, prefix)
    await page.keyboard.press('Enter')
    assert.equal(await page.evaluate(() => window.cnoteApp.workspace.activeLeaf.getView().cm.state.doc.toString()), `${prefix}内容\n${prefix}`)
  }
  console.log('PASS: actual context menu copies plain text and Enter continues journal prefixes')
  await page.evaluate(async () => {
    const leaf = window.cnoteApp.workspace.activeLeaf
    const view = leaf.getView()
    const text = '- - 事件\n- = 心情\n- ~ 想法\n- ! 重要\n- & 关注'
    view.cm.dispatch({ changes: { from: 0, to: view.cm.state.doc.length, insert: text } })
    await view.save()
    leaf.setPreview(true)
  })
  await page.waitForFunction(() => window.cnoteApp.workspace.activeLeaf.getView().cm.state.readOnly)
  const preview = page.locator('.cm-content')
  assert.equal((await preview.textContent()).includes('- ='), false)
  assert.equal((await preview.textContent()).includes('- -'), false)
  assert.equal(await page.locator('.cm-bujo-mood').count(), 1)
  assert.equal(await page.locator('.cm-bujo-event').count(), 1)
  await page.evaluate(() => {
    const cm = window.cnoteApp.workspace.activeLeaf.getView().cm
    cm.dispatch({ selection: { anchor: 0, head: cm.state.doc.length } })
    cm.focus()
  })
  await page.keyboard.press('Control+c')
  assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n'), '事件\n心情\n想法\n重要\n关注')
  console.log('PASS: preview hides journal markers, keeps colors and copies only visible text')
} finally { await browser?.close(); await server.close() }
