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
  await page.getByRole('button', { name: '添加视图', exact: true }).click()
  await page.getByLabel('视图名称', { exact: true }).fill('Table')
  await page.getByRole('button', { name: '创建视图', exact: true }).click()
  assert.match(await page.getByRole('alert').innerText(), /已存在/)
  await page.getByLabel('视图名称', { exact: true }).fill('Projects')
  await page.getByLabel('视图类型', { exact: true }).selectOption('list')
  await page.getByRole('button', { name: '创建视图', exact: true }).click()
  assert.equal(await page.getByLabel('Base 视图', { exact: true }).inputValue(), '1')
  await page.getByRole('button', { name: '过滤条件', exact: true }).click()
  await page.getByRole('button', { name: '添加条件', exact: true }).click()
  await page.getByRole('textbox', { name: '条件值', exact: true }).fill('book')
  await page.evaluate(() => {
    window.draftInput = document.querySelector('[aria-label="条件值"]')
    window.cnoteApp.metadataCache.trigger('changed', 'background.md')
    window.cnoteApp.metadataCache.trigger('resolved')
  })
  assert.equal(await page.evaluate(() => document.querySelector('[aria-label="条件值"]') === window.draftInput), true)
  assert.equal(await page.getByLabel('条件值', { exact: true }).inputValue(), 'book')
  await page.getByRole('button', { name: '添加条件组', exact: true }).click()
  await page.getByRole('textbox', { name: '条件值', exact: true }).last().fill('project')
  await page.getByRole('combobox', { name: '过滤范围' }).selectOption('0')
  await page.getByRole('button', { name: '添加条件', exact: true }).click()
  await page.getByLabel('属性', { exact: true }).fill('file.ext')
  await page.getByRole('textbox', { name: '条件值', exact: true }).fill('md')
  await page.getByRole('button', { name: '应用过滤' }).click()
  await page.waitForFunction(() => window.cnoteApp.workspace.activeLeaf.view.getViewData().includes('file.ext'))
  const source = await page.evaluate(async () => {
    const view = window.cnoteApp.workspace.activeLeaf.view
    await view.save()
    return view.getViewData()
  })
  assert.match(source, /note.type == "book"/)
  assert.match(source, /note.type == "project"/)
  assert.match(source, /file.ext == "md"/)
  await page.getByRole('button', { name: '过滤条件', exact: true }).click()
  await page.getByRole('textbox', { name: '条件值', exact: true }).first().fill('cancelled')
  await page.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal(await page.evaluate(() => window.cnoteApp.workspace.activeLeaf.view.getViewData()), source)
  await page.evaluate(() => {
    const view = window.cnoteApp.workspace.activeLeaf.view
    view.setState({ ...view.getState(), mode: 'view' })
  })
  assert.equal(await page.getByRole('button', { name: '过滤条件', exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: '添加视图', exact: true }).count(), 0)
  await page.evaluate(async () => { await window.cnoteApp.workspace.openFile('embed.md') })
  await page.locator('.cm-base-widget').waitFor()
  await page.getByRole('button', { name: '添加视图', exact: true }).click()
  await page.getByLabel('视图名称', { exact: true }).fill('Embedded view')
  await page.getByRole('button', { name: '创建视图', exact: true }).click()
  assert.equal(await page.getByLabel('Base 视图', { exact: true }).inputValue(), '1')
  await page.getByLabel('Base 视图', { exact: true }).selectOption('0')
  await page.getByLabel('Base 视图', { exact: true }).selectOption('1')
  await page.getByRole('button', { name: '过滤条件', exact: true }).click()
  await page.getByRole('button', { name: '添加条件', exact: true }).click()
  await page.getByRole('textbox', { name: '条件值', exact: true }).fill('embedded')
  await page.evaluate(() => {
    window.draftInput = document.querySelector('[aria-label="条件值"]')
    window.cnoteApp.metadataCache.trigger('changed', 'background.md')
    window.cnoteApp.metadataCache.trigger('resolved')
  })
  await page.waitForTimeout(150)
  assert.equal(await page.evaluate(() => document.querySelector('[aria-label="条件值"]') === window.draftInput), true)
  await page.getByRole('button', { name: '应用过滤' }).click()
  await page.waitForFunction(() => window.cnoteApp.workspace.activeLeaf.view.cm.state.doc.toString().includes('embedded'))
  await page.evaluate(() => window.cnoteApp.workspace.activeLeaf.view.cm.focus())
  await page.keyboard.press('Control+z')
  assert.equal(await page.evaluate(() => window.cnoteApp.workspace.activeLeaf.view.cm.state.doc.toString().includes('embedded')), false)
  await page.evaluate(() => {
    const view = window.cnoteApp.workspace.activeLeaf.view
    view.setState({ ...view.getState(), mode: 'view' })
  })
  assert.equal(await page.getByRole('button', { name: '过滤条件', exact: true }).count(), 0)
  await page.evaluate(async () => {
    const app = window.cnoteApp
    await app.vault.write('conflict.md', 'Original')
    const leaf = await app.workspace.openFile('conflict.md')
    const view = leaf.view
    view.setState({...view.getState(), mode:'edit'})
  })
  await page.waitForFunction(() => window.cnoteApp.workspace.activeLeaf.view.cm?.state.doc.toString() === 'Original')
  await page.evaluate(async () => {
    const app = window.cnoteApp
    const view = app.workspace.activeLeaf.view
    view.cm.dispatch({changes:{from:0,to:view.cm.state.doc.length,insert:'Local edit'}})
    await app.vault.write('conflict.md', 'Remote edit')
    await view.save()
  })
  await page.getByRole('button', {name:'处理保存冲突',exact:true}).click()
  assert.match(await page.getByLabel('当前编辑', {exact:true}).inputValue(), /Local edit/)
  assert.equal(await page.getByLabel('磁盘版本', {exact:true}).inputValue(), 'Remote edit')
  assert.equal(await page.getByRole('button', {name:'放弃编辑并重新加载',exact:true}).isDisabled(), true)
  await page.getByRole('button', {name:'保存副本并重新加载',exact:true}).click()
  await page.waitForFunction(() => window.cnoteApp.workspace.activeLeaf.view.cm.state.doc.toString() === 'Remote edit')
  const saved = await page.evaluate(async () => {
    const app = window.cnoteApp
    const copy = app.vault.getFiles().find(file => file.path.startsWith('conflict.conflict-'))
    return {original: await app.vault.read('conflict.md'), copy: copy && await app.vault.read(copy.path)}
  })
  assert.equal(saved.original, 'Remote edit')
  assert.match(saved.copy, /Local edit/)
  await page.evaluate(async () => {
    const {renderBase} = await import('/src/plugins/core/bases/baseRenderer.ts')
    const container = document.createElement('div')
    container.id = 'large-base-test'
    document.body.append(container)
    renderBase(container, {source:'views: [{type: table, name: All, order: [file.name]}]', openFile:()=>{}, metadata:{
      getFiles:()=>Array.from({length:250},(_,i)=>({path:'Note'+i+'.md',stem:'Note'+i,extension:'.md',mtime:1,size:1})),
      get:()=>null, getBacklinksForFile:()=>({sources:new Map()})
    }})
  })
  assert.equal(await page.locator('#large-base-test tbody tr').count(), 100)
  await page.locator('#large-base-test').getByRole('button',{name:'下一页'}).click()
  await page.locator('#large-base-test').getByRole('button',{name:'下一页'}).click()
  assert.equal(await page.locator('#large-base-test tbody tr').count(), 50)
  await page.locator('#large-base-test').getByLabel('搜索 Base').fill('Note249')
  await page.waitForFunction(()=>document.querySelectorAll('#large-base-test tbody tr').length===1)
  await page.locator('#large-base-test').evaluate(el=>el.remove())
  assert.deepEqual(errors, [])
  console.log('PASS: global/view nested filters, apply/save, cancel, embedded editing and undo')
} finally { await browser?.close(); await server.close() }
