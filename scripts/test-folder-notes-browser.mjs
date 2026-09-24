import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'
const { chromium } = await import(pathToFileURL(process.argv[2]).href)
const server = await createServer({ server: { host: '127.0.0.1', port: 4188, strictPort: true } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
  const page = await browser.newPage()
  await page.goto('http://127.0.0.1:4188')
  await page.locator('.vault-gate__input').fill('FolderNotesTest')
  await page.locator('.vault-gate__create button').click()
  await page.locator('.file-tree__toolbar').waitFor()
  await page.evaluate(async () => {
    await window.cnoteApp.pluginManager.disable('recent-files')
    await window.cnoteApp.vault.mkdir('Alpha')
    await window.cnoteApp.vault.write('Alpha/Alpha.md', '# Existing body')
    await window.cnoteApp.vault.mkdir('Beta')
  })
  const alpha = page.locator('.file-tree__row[data-path="Alpha"]')
  await alpha.locator('.file-tree__name').click()
  await page.waitForFunction(() => window.cnoteApp.workspace.activeLeaf?.getView()?.file === 'Alpha/Alpha.md')
  await alpha.locator('.file-tree__folder-icon').click()
  await page.locator('.file-tree__row[data-path="Alpha/Alpha.md"]').waitFor({ state: 'visible' })
  await alpha.click({ button: 'right' })
  await page.getByText('设为项目文件夹', { exact: true }).click()
  await page.waitForFunction(async () => (await window.cnoteApp.vault.read('Alpha/Alpha.md')).includes('status: active'))
  assert.ok((await page.evaluate(() => window.cnoteApp.vault.read('Alpha/Alpha.md'))).endsWith('# Existing body'))
  await page.locator('.file-tree__row[data-path="Beta"]').click({ button: 'right' })
  await page.getByText('设为项目文件夹', { exact: true }).click()
  await page.waitForFunction(() => window.cnoteApp.workspace.activeLeaf?.getView()?.file === 'Beta/Beta.md')
  assert.match(await page.evaluate(() => window.cnoteApp.vault.read('Beta/Beta.md')), /type: project\nstatus: active/)
  await page.evaluate(async () => {
    window.betaView = window.cnoteApp.workspace.activeLeaf.getView()
    await window.cnoteApp.pluginManager.disable('folder-notes')
  })
  await alpha.locator('.file-tree__name').click()
  assert.equal(await page.evaluate(() => window.betaView.file), 'Beta/Beta.md')
  await alpha.click({ button: 'right' })
  assert.equal(await page.getByText('设为项目文件夹', { exact: true }).count(), 0)
  console.log('PASS: folder name opens note, arrow expands, menu creates/updates YAML, disabling removes behavior')
} finally { await browser?.close(); await server.close() }
