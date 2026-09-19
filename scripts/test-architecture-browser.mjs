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

  const result=await page.evaluate(async()=>{
    const app=window.cnoteApp,view=app.workspace.activeLeaf.getView(),leaf=app.workspace.activeLeaf;
    const original=await app.vault.read('Tasks.md');
    await app.pluginManager.enable('tasks');
    view.cm.dispatch({changes:{from:0,to:view.cm.state.doc.length,insert:'LOCAL UNSAVED DRAFT'}});
    await app.vault.write('Tasks.md','EXTERNAL VERSION');
    await view.save();
    let closeRejected=false,disableRejected=false;
    try{await app.close()}catch{closeRejected=true}
    try{await app.pluginManager.disable('tasks')}catch{disableRejected=true}
    const preserved=Boolean(view.cm)&&view.isDirty()&&view.cm.state.doc.toString().includes('LOCAL UNSAVED DRAFT');
    app.workspace.getLeaf('tab');
    app.workspace.closeLeaf(leaf.id);
    await new Promise(resolve=>setTimeout(resolve,100));
    const tabPreserved=app.workspace.getViewOfLeaf(leaf.id)===view;
    await app.vault.write('Tasks.md',original);
    await view.save();
    const saved=!view.isDirty();
    await app.close();
    return {closeRejected,disableRejected,preserved,tabPreserved,saved,destroyed:!view.cm,disk:await app.adapter.read('Tasks.md')};
  });
  for(const key of ['closeRejected','disableRejected','preserved','tabPreserved','saved','destroyed'])assert.equal(result[key],true,key);
  assert.ok(result.disk.includes('LOCAL UNSAVED DRAFT'));
  assert.deepEqual(errors,[]);
  console.log('PASS: conflict blocks app/tab/plugin close, draft retained, resolution allows save and close retry');
} finally {await browser?.close();await server.close()}
