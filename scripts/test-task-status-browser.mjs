import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'
const { chromium } = await import(pathToFileURL(process.argv[2]).href)
const server = await createServer({server:{host:'127.0.0.1',port:4179,strictPort:true}})
let browser
try {
  await server.listen()
  browser = await chromium.launch({headless:true,executablePath:process.argv[3]})
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('http://127.0.0.1:4179')
  await page.locator('.vault-gate__input').fill('TaskStatus')
  await page.locator('.vault-gate__create button').click()
  await page.locator('.file-tree__toolbar').waitFor()
  await page.evaluate(async () => {
    const app = window.cnoteApp
    await app.vault.write('Tasks.md','- [ ] Buy milk\n- [ ] Other task\n')
    const snapshot = await app.vault.readTextSnapshot('Tasks.md')
    await app.metadataCache.acceptFileContent('Tasks.md',snapshot.content,snapshot.contentHash)
    await app.pluginManager.enable('tasks')
    app.getPluginApi('tasks').selectPreset('all')
    app.openViewTab('tasks','任务汇总')
  })
  const row = page.locator('.task-view__task').filter({hasText:'Buy milk'})
  for (const [label,marker] of [['取消 [-]','-'],['延迟 [>]','>'],['已迁移 [<]','<'],['进行中 [/]','/'],['完成 [x]','x'],['待办 [ ]',' ']]) {
    await row.click({button:'right'})
    await page.getByRole('menuitem',{name:label,exact:true}).click()
    await page.waitForFunction(async marker=>(await window.cnoteApp.vault.read('Tasks.md')).startsWith('- ['+marker+'] Buy milk'),marker)
    await page.waitForFunction(marker=>window.cnoteApp.metadataCache.get('Tasks.md').lists[0].status===marker,marker)
  }
  assert.equal(await page.evaluate(()=>window.cnoteApp.vault.read('Tasks.md')), '- [ ] Buy milk\n- [ ] Other task\n')
  await row.focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem',{name:'取消 [-]',exact:true}).click()
  await page.waitForFunction(()=>window.cnoteApp.metadataCache.get('Tasks.md').lists[0].status==='-')
  await page.getByLabel('完成状态',{exact:true}).selectOption('cancelled')
  assert.equal(await page.locator('.task-view__task').count(),1)
  await page.getByLabel('完成状态',{exact:true}).selectOption('open')
  assert.equal(await page.locator('.task-view__task').count(),1)
  assert.match(await page.locator('.task-view__task').innerText(),/Other task/)
  assert.deepEqual(errors,[])
  console.log('PASS: right-click and keyboard menus, six persisted task states, completion cleanup and filters')
} finally {await browser?.close();await server.close()}
