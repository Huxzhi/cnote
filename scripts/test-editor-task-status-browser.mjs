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
  // Click the actual widget, not its surrounding task text. Keep the cursor on
  // another line so live preview renders the checkbox replacement.
  for (const [label, marker] of [['取消 [-]', '-'], ['延迟 [>]', '>'], ['已迁移 [<]', '<'], ['完成 [x]', 'x']]) {
    await page.evaluate(() => {
      const cm = window.cnoteApp.workspace.activeLeaf.getView().cm
      cm.dispatch({selection:{anchor:cm.state.doc.length}})
    })
    const before = await page.evaluate(()=>window.cnoteApp.workspace.activeLeaf.getView().cm.state.doc.toString())
    await page.locator('.cm-task-checkbox').first().click({button:'right'})
    assert.equal(await page.evaluate(()=>window.cnoteApp.workspace.activeLeaf.getView().cm.state.doc.toString()),before, 'right-click must not toggle completion')
    await page.getByRole('menuitem',{name:'任务状态',exact:true}).hover()
    await page.getByRole('menuitem',{name:label,exact:true}).click()
    assert.ok(await page.evaluate(marker=>window.cnoteApp.workspace.activeLeaf.getView().cm.state.doc.toString().includes('- ['+marker+'] Buy milk'),marker))
    await page.keyboard.press('Control+z')
    assert.equal(await page.evaluate(()=>window.cnoteApp.workspace.activeLeaf.getView().cm.state.doc.toString()),before)
  }
  await page.evaluate(() => {
    const cm = window.cnoteApp.workspace.activeLeaf.getView().cm
    cm.dispatch({selection:{anchor:cm.state.doc.length}})
  })
  await page.locator('.cm-task-checkbox').first().click()
  assert.ok(await page.evaluate(()=>window.cnoteApp.workspace.activeLeaf.getView().cm.state.doc.toString().includes('- [x] Buy milk')))
  await page.evaluate(() => window.cnoteApp.workspace.activeLeaf.getView().cm.focus())
  await page.keyboard.press('Control+z')
  for(const [label,marker] of [['取消 [-]','-'],['延迟 [>]','>'],['已迁移 [<]','<']]) {
    await page.locator('.cm-line').filter({hasText:'Buy milk'}).click({button:'right'})
    await page.getByRole('menuitem',{name:'任务状态',exact:true}).hover()
    await page.getByRole('menuitem',{name:label,exact:true}).click()
    assert.ok(await page.evaluate(marker=>window.cnoteApp.workspace.activeLeaf.getView().cm.state.doc.toString().includes('- ['+marker+'] Buy milk'),marker))
    await page.keyboard.press('Control+z')
    assert.ok(await page.evaluate(()=>window.cnoteApp.workspace.activeLeaf.getView().cm.state.doc.toString().includes('- [ ] Buy milk')))
  }
  // Consecutive changes with a save while the menu is open must survive
  // managed frontmatter insertion/update and retain a widget for every state.
  await page.evaluate(() => {
    const cm = window.cnoteApp.workspace.activeLeaf.getView().cm
    cm.dispatch({selection:{anchor:cm.state.doc.length}})
  })
  for (const [label, marker] of [['进行中 [/]', '/'], ['取消 [-]', '-'], ['延迟 [>]', '>'], ['已迁移 [<]', '<'], ['完成 [x]', 'x'], ['待办 [ ]', ' ']]) {
    await page.locator('.cm-task-checkbox').first().click({button:'right'})
    await page.getByRole('menuitem',{name:'任务状态',exact:true}).hover()
    await page.evaluate(async () => { await window.cnoteApp.workspace.activeLeaf.getView().save() })
    await page.getByRole('menuitem',{name:label,exact:true}).click()
    assert.ok(await page.evaluate(marker=>window.cnoteApp.workspace.activeLeaf.getView().cm.state.doc.toString().includes('- ['+marker+'] Buy milk'),marker))
    await page.locator(`.cm-task-control[data-status="${marker}"]`).waitFor()
    assert.equal(await page.locator('.cm-task-checkbox').first().getAttribute('aria-label'),label)
    assert.equal(await page.locator('.notice').filter({hasText:'重新右键'}).count(),0)
  }
  // A genuine edit to this task must still invalidate the menu.
  await page.locator('.cm-task-checkbox').first().click({button:'right'})
  await page.getByRole('menuitem',{name:'任务状态',exact:true}).hover()
  await page.evaluate(() => {
    const cm = window.cnoteApp.workspace.activeLeaf.getView().cm
    const from = cm.state.doc.toString().indexOf('Buy milk')
    cm.dispatch({changes:{from,to:from+8,insert:'Buy tea'}})
  })
  await page.getByRole('menuitem',{name:'取消 [-]',exact:true}).click()
  assert.ok(await page.evaluate(()=>window.cnoteApp.workspace.activeLeaf.getView().cm.state.doc.toString().includes('- [ ] Buy tea')))
  assert.equal(await page.locator('.notice').filter({hasText:'任务已变化'}).count(),1)
  await page.locator('.cm-line').filter({hasText:'Code task'}).click({button:'right'})
  assert.equal(await page.getByRole('menuitem',{name:'任务状态',exact:true}).count(),0)
  await page.keyboard.press('Escape')
  await page.locator('.cm-line').filter({hasText:'Plain text'}).click({button:'right'})
  assert.equal(await page.getByRole('menuitem',{name:'任务状态',exact:true}).count(),0)
  await page.keyboard.press('Escape')
  await page.evaluate(async () => {
    const view = window.cnoteApp.workspace.activeLeaf.getView()
    const cm = view.cm
    cm.dispatch({changes:{from:cm.state.doc.length,insert:'\n\n- [/] Working\n- [-] Cancelled\n> - [>] Deferred\n1. [<] Migrated\n- [X] Done\n- [ ] Pending'}})
    await view.save()
    view.setState({...view.getState(),mode:'view'})
  })
  for (const marker of ['/', '-', '>', '<', 'X', ' ']) {
    const checkbox = page.locator(`.cm-task-control[data-status="${marker}"] input`).last()
    await checkbox.waitFor()
    assert.equal(await checkbox.isDisabled(),true)
  }
  assert.deepEqual(errors,[])
  console.log('PASS: CM6 task states, consecutive menus across saves, genuine stale-task guard, undo, code exclusions, and preview widgets including quoted/ordered tasks')
} finally {await browser?.close();await server.close()}
