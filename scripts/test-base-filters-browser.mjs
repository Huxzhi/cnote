// Usage: node scripts/test-base-filters-browser.mjs <playwright-module> [chrome-executable]
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'
const { chromium } = await import(pathToFileURL(process.argv[2]).href)
const server = await createServer({ server: { host: '127.0.0.1', port: 4177, strictPort: true } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('http://127.0.0.1:4177')
  await page.locator('.vault-gate__input').fill('BaseFilters')
  await page.locator('.vault-gate__create button').click()
  await page.locator('.file-tree__toolbar').waitFor()
  await page.evaluate(async () => {
    const app = window.cnoteApp
    const source = 'views:\n  - type: table\n    name: Table\n    order: [file.name]\n'
    await app.vault.write('sample.base', source)
    await app.vault.write('embed.md', '# Filters\n\n```base\n' + source + '```\n\nEnd\n')
    await app.workspace.openFile('sample.base')
  })
  await page.getByRole('button', { name: '过滤条件', exact: true }).click()
  await page.getByRole('button', { name: '添加条件', exact: true }).click()
  await page.getByRole('textbox', { name: '条件值', exact: true }).fill('book')
  await page.getByRole('button', { name: '添加条件组', exact: true }).click()
  await page.getByRole('textbox', { name: '条件值', exact: true }).last().fill('project')
  await page.getByRole('combobox', { name: '过滤范围' }).selectOption('0')
  await page.getByRole('button', { name: '添加条件', exact: true }).click()
  await page.getByLabel('属性', { exact: true }).fill('file.ext')
  await page.getByRole('textbox', { name: '条件值', exact: true }).fill('md')
  await page.getByRole('button', { name: '应用过滤' }).click()
  await page.waitForFunction(() => window.cnoteApp.workspace.activeLeaf.getView().getViewData().includes('file.ext'))
  const source = await page.evaluate(async () => {
    const view = window.cnoteApp.workspace.activeLeaf.getView()
    await view.save()
    return view.getViewData()
  })
  assert.match(source, /note.type == "book"/)
  assert.match(source, /note.type == "project"/)
  assert.match(source, /file.ext == "md"/)
  await page.getByRole('button', { name: '过滤条件', exact: true }).click()
  await page.getByRole('textbox', { name: '条件值', exact: true }).first().fill('cancelled')
  await page.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal(await page.evaluate(() => window.cnoteApp.workspace.activeLeaf.getView().getViewData()), source)
  await page.evaluate(() => {
    const view = window.cnoteApp.workspace.activeLeaf.getView()
    view.setState({ ...view.getState(), mode: 'view' })
  })
  assert.equal(await page.getByRole('button', { name: '过滤条件', exact: true }).count(), 0)
  await page.evaluate(async () => { await window.cnoteApp.workspace.openFile('embed.md') })
  await page.locator('.cm-base-widget').waitFor()
  await page.getByRole('button', { name: '过滤条件', exact: true }).click()
  await page.getByRole('button', { name: '添加条件', exact: true }).click()
  await page.getByRole('textbox', { name: '条件值', exact: true }).fill('embedded')
  await page.getByRole('button', { name: '应用过滤' }).click()
  await page.waitForFunction(() => window.cnoteApp.workspace.activeLeaf.getView().cm.state.doc.toString().includes('embedded'))
  await page.evaluate(() => window.cnoteApp.workspace.activeLeaf.getView().cm.focus())
  await page.keyboard.press('Control+z')
  assert.equal(await page.evaluate(() => window.cnoteApp.workspace.activeLeaf.getView().cm.state.doc.toString().includes('embedded')), false)
  await page.evaluate(() => {
    const view = window.cnoteApp.workspace.activeLeaf.getView()
    view.setState({ ...view.getState(), mode: 'view' })
  })
  assert.equal(await page.getByRole('button', { name: '过滤条件', exact: true }).count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS: global/view nested filters, apply/save, cancel, embedded editing and undo')
} finally { await browser?.close(); await server.close() }
