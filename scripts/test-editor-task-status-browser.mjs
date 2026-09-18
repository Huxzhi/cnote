import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'
const { chromium } = await import(pathToFileURL(process.argv[2]).href)
const server = await createServer({server:{host:'127.0.0.1',port:4180,strictPort:true}})
let browser
try {
  await server.listen()
  browser = await chromium.launch({headless:true,executablePath:process.argv[3]})
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror',error=>errors.push(error.message))
  await page.goto('http://127.0.0.1:4180')
  await page.locator('.vault-gate__input').fill('EditorTasks')
  await page.locator('.vault-gate__create button').click()
  await page.locator('.file-tree__toolbar').waitFor()
  await page.evaluate(async()=>{
    const app=window.cnoteApp
    await app.pluginManager.disable('tasks')
    await app.vault.write('Tasks.md','- [ ] Buy milk\n\n```md\n- [ ] Code task\n```\n\nPlain text')
    await app.workspace.openFile('Tasks.md')
  })
  assert.equal(await page.evaluate(()=>Boolean(window.cnoteApp.getPluginApi('tasks'))),false)
  for(const [label,marker] of [['取消 [-]','-'],['延迟 [>]','>'],['已迁移 [<]','<']]) {
    await page.locator('.cm-line').filter({hasText:'Buy milk'}).click({button:'right'})
    await page.getByRole('menuitem',{name:'任务状态',exact:true}).hover()
    await page.getByRole('menuitem',{name:label,exact:true}).click()
    assert.ok(await page.evaluate(marker=>window.cnoteApp.workspace.activeLeaf.getView().cm.state.doc.toString().includes('- ['+marker+'] Buy milk'),marker))
    await page.keyboard.press('Control+z')
    assert.ok(await page.evaluate(()=>window.cnoteApp.workspace.activeLeaf.getView().cm.state.doc.toString().includes('- [ ] Buy milk')))
  }
  await page.locator('.cm-line').filter({hasText:'Code task'}).click({button:'right'})
  assert.equal(await page.getByRole('menuitem',{name:'任务状态',exact:true}).count(),0)
  await page.keyboard.press('Escape')
  await page.locator('.cm-line').filter({hasText:'Plain text'}).click({button:'right'})
  assert.equal(await page.getByRole('menuitem',{name:'任务状态',exact:true}).count(),0)
  assert.deepEqual(errors,[])
  console.log('PASS: CM6 context task states work without Tasks plugin, undo cleanly, and exclude code/plain text')
} finally {await browser?.close();await server.close()}
