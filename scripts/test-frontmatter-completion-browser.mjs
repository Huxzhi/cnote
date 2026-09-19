import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'
const { chromium } = await import(pathToFileURL(process.argv[2]).href)
const server = await createServer({server:{host:'127.0.0.1',port:4184,strictPort:true}})
let browser
try {
  await server.listen()
  browser = await chromium.launch({headless:true,executablePath:process.argv[3]})
  const page = await browser.newPage()
  await page.goto('http://127.0.0.1:4184')
  await page.locator('.vault-gate__input').fill('Frontmatter')
  await page.locator('.vault-gate__create button').click()
  await page.locator('.file-tree__toolbar').waitFor()
  await page.evaluate(async () => {
    const app = window.cnoteApp
    await app.vault.write('Source.md','---\nstatus: active\ncategory: project\ntags: [alpha, beta]\n---\n')
    await app.vault.write('Edit.md','---\nstatus: draft\ntags: [alpha]\n---\nBody')
    await app.metadataCache.rebuild()
    await app.workspace.openFile('Edit.md')
  })
  // Input.value is a property, so find rows through the live input value.
  const inputFor = async key => {
    const index = await page.locator('.cm-frontmatter-key-input').evaluateAll((inputs,key)=>inputs.findIndex(input=>input.value===key),key)
    return page.locator('.cm-frontmatter-row').nth(index).locator('.cm-frontmatter-value')
  }
  await page.locator('.cm-frontmatter-key-input').first().waitFor()
  let value = await inputFor('status')
  await value.fill('ac')
  assert.deepEqual(await value.evaluate(input=>Array.from(input.list.options,option=>option.value)),['active'])
  await value.fill('active')
  await value.press('Tab')
  await page.waitForFunction(()=>window.cnoteApp.workspace.activeLeaf.getView().cm.state.doc.toString().includes('status: active'))
  value = await inputFor('tags')
  await value.fill('alpha, b')
  assert.deepEqual(await value.evaluate(input=>Array.from(input.list.options,option=>option.value)),['alpha, beta'])
  await value.fill('alpha, beta')
  await value.press('Tab')
  await page.locator('.cm-frontmatter-widget .cm-frontmatter-add-btn').click()
  const key = page.locator('.cm-frontmatter-key-input').last()
  await key.fill('cat')
  assert.deepEqual(await key.evaluate(input=>Array.from(input.list.options,option=>option.value)),['category'])
  await key.fill('category')
  await key.press('Tab')
  value = await inputFor('category')
  await value.focus()
  assert.ok((await value.evaluate(input=>Array.from(input.list.options,option=>option.value))).includes('project'))
  await value.fill('project')
  await value.press('Tab')
  await page.evaluate(()=>window.cnoteApp.workspace.activeLeaf.getView().save())
  assert.equal(await page.evaluate(()=>window.cnoteApp.metadataCache.get('Edit.md').frontmatter.category),'project')
  console.log('PASS: metadata-backed keys, scoped values, array continuation and saved frontmatter')
} finally { await browser?.close(); await server.close() }
