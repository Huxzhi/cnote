import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'
const { chromium } = await import(pathToFileURL(process.argv[2]).href)
const server = await createServer({server:{host:'127.0.0.1',port:4182,strictPort:true}})
let browser
try {
  await server.listen()
  browser = await chromium.launch({headless:true,executablePath:process.argv[3]})
  const page = await browser.newPage()
  await page.goto('http://127.0.0.1:4182')
  await page.locator('.vault-gate__input').fill('PluginContract')
  await page.locator('.vault-gate__create button').click()
  await page.locator('.file-tree__toolbar').waitFor()
  await page.evaluate(async () => {
    const app = window.cnoteApp
    await app.pluginManager.disable('tags')
    await app.vault.write('Tags.md','#alpha\n')
    await app.workspace.openFile('Tags.md')
  })
  await page.waitForFunction(() => !!window.cnoteApp.workspace.activeLeaf?.getView()?.cm)
  const result = await page.evaluate(async () => {
    const app = window.cnoteApp, manager = app.pluginManager
    const check = (value,message) => { if (!value) throw new Error(message) }
    const view = app.workspace.activeLeaf.getView()
    view.cm.dispatch({changes:{from:view.cm.state.doc.length,insert:'\n#beta\n'}})
    await view.save()
    check(app.metadataCache.getTags().includes('beta'),'tag extraction lost when UI disabled')
    check(!document.querySelector('.cm-hashtag'),'disabled tag highlight remained')
    await app.vault.mkdir('.cnote/plugins/demo')
    const manifest = {id:'demo',name:'Demo',description:'test',version:'1.0.0',apiVersion:1,execution:'host',entry:'main.js',permissions:['metadata.read','ui.commands','vault.read'],vaultPaths:['notes/**'],capabilities:['metadata.tags']}
    await app.vault.write('.cnote/plugins/demo/manifest.json',JSON.stringify(manifest))
    await app.vault.write('.cnote/plugins/demo/main.js',`window.demoExecuted = (window.demoExecuted || 0) + 1;
      export default { async activate(ctx) {
        window.demoContext = ctx;
        ctx.commands.register({id:'hello',name:'Hello',callback(){}});
        await ctx.data.save({ok:true});
        return () => { window.demoCleaned = true; };
      } }`)
    await app.vault.write('.cnote/plugins/demo/styles.css','.demo-test { color: red; }')
    await manager.refreshExternal()
    check(!window.demoExecuted,'scan executed plugin')
    try { await manager.enable('demo') } catch {}
    check(!window.demoExecuted,'untrusted code executed')
    await manager.approveExternal('demo')
    await manager.enable('demo')
    check(window.demoExecuted===1,'approved code did not execute')
    check(document.querySelector('style[data-plugin="demo"]'),'CSS missing')
    check(app.commands.listCommands().some(c=>c.id==='demo:hello'),'command missing')
    let denied = false
    try { await window.demoContext.vault.read('.cnote/settings.json') } catch { denied=true }
    check(denied,'configuration path access not rejected')
    await manager.disable('demo')
    check(window.demoContext.signal.aborted && window.demoCleaned,'unload cleanup failed')
    check(!document.querySelector('style[data-plugin="demo"]'),'CSS survived unload')
    check(!app.commands.listCommands().some(c=>c.id==='demo:hello'),'command survived unload')
    check((await app.readPluginData('demo')).ok,'plugin settings lost')
    await app.vault.write('.cnote/plugins/demo/main.js','window.updatedExecuted=true; export default { activate() {} }')
    await manager.refreshExternal()
    try { await manager.enable('demo') } catch {}
    check(!window.updatedExecuted,'old trust accepted new code')
    await manager.approveExternal('demo')
    await manager.enable('demo')
    check(window.updatedExecuted,'updated plugin failed')
    await manager.revokeExternal('demo')
    try { await manager.enable('demo') } catch {}
    check(!manager.isEnabled('demo'),'revoked package enabled')
    await manager.enable('tags')
    return app.metadataCache.getTags()
  })
  assert.ok(result.includes('beta'))
  console.log('PASS: tags without UI, OPFS dynamic modules, explicit trust, package changes, scope checks, cleanup and revocation')
} finally { await browser?.close(); await server.close() }
