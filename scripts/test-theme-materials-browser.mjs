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

  await page.evaluate(async()=>{
    const t=await import('/src/theme.ts');
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><defs><linearGradient id="g"><stop stop-color="#bd8565"/><stop offset="1" stop-color="#576b62"/></linearGradient></defs><rect width="1280" height="720" fill="url(#g)"/><circle cx="300" cy="300" r="240" fill="#e6cda4"/></svg>';
    t.applyAppearance({...t.readAppearance(window.cnoteApp.configStore),theme:'light',backgroundImagePath:'.cnote/backgrounds/test.svg',backgroundOpacity:100},undefined,'data:image/svg+xml,'+encodeURIComponent(svg));
  });
  const surface = page.locator('.workspace-region--main .pane-tabs__content').first();
  assert.match(await surface.evaluate(el=>getComputedStyle(el).backgroundColor),/0\.92/);
  assert.equal(await page.locator('.markdown-editor .cm-editor').evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
  await page.screenshot({path:'node_modules/theme-background-separated.png'});
  await page.evaluate(()=>document.documentElement.style.setProperty('--workspace-content-opacity','100%'));
  assert.ok(!/0\.92/.test(await surface.evaluate(el=>getComputedStyle(el).backgroundColor)));
  assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.workspace'),'::before').opacity),'1');
  await page.evaluate(()=>document.documentElement.style.setProperty('--custom-background-opacity','0'));
  assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.workspace'),'::before').opacity),'0');
  for (const theme of ['dark','light','sepia','contrast']) {
    await page.evaluate(async theme=>{
      const t=await import('/src/theme.ts');t.setTheme(window.cnoteApp.configStore,theme);
    },theme);
    const panel=page.locator('.workspace-region--main .pane-tabs').first();
    assert.equal(await panel.evaluate(el=>getComputedStyle(el).borderRadius),'14px');
    await page.locator('.cm-line').filter({hasText:'Buy milk'}).click({button:'right'});
    assert.equal(await page.locator('.menu').first().evaluate(el=>getComputedStyle(el).borderRadius),'16px');
    if(theme==='contrast') assert.equal(await page.locator('.menu').first().evaluate(el=>getComputedStyle(el).backdropFilter),'none');
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.screenshot({path:'node_modules/theme-'+theme+'.png'});
    await page.keyboard.press('Escape');
  }
  await page.evaluate(async()=>{
    const t=await import('/src/theme.ts');const s=window.cnoteApp.configStore;
    t.setTheme(s,'light');
    t.setThemeVariable(s,'--workspace-panel-radius','22px');
    t.setThemeVariable(s,'--workspace-glass-blur','0px');
    t.setThemeVariable(s,'--workspace-glass-opacity','100%');
    await s.flush();
  });
  assert.equal(await page.locator('.workspace-region--main .pane-tabs').first().evaluate(el=>getComputedStyle(el).borderRadius),'22px');
  await page.reload();
  await page.locator('.file-tree__toolbar').waitFor();
  assert.equal(await page.locator('.workspace-region--main .pane-tabs').first().evaluate(el=>getComputedStyle(el).borderRadius),'22px');
  await page.evaluate(async()=>{const t=await import('/src/theme.ts');t.resetThemeExtension(window.cnoteApp.configStore)});
  assert.equal(await page.locator('.workspace-region--main .pane-tabs').first().evaluate(el=>getComputedStyle(el).borderRadius),'14px');
  await page.getByRole('button',{name:'设置',exact:true}).click();
  const opacity = page.locator('.settings-view__row').filter({has:page.getByText('玻璃不透明度',{exact:true})}).locator('input[type="range"]');
  await opacity.fill('100');
  await opacity.dispatchEvent('input');
  assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue('--workspace-glass-opacity')),'100%');
  const radius = page.locator('.settings-view__row').filter({has:page.getByText('浮层圆角',{exact:true})}).locator('input[type="range"]');
  await radius.fill('24');
  await radius.dispatchEvent('input');
  assert.equal(await page.locator('.modal').evaluate(el=>getComputedStyle(el).borderRadius),'24px');
  await page.screenshot({path:'node_modules/theme-settings.png'});
  await page.keyboard.press('Escape');
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await page.locator('.pane-tabs__tab').first().evaluate(el=>getComputedStyle(el).transitionDuration),'0s');
  await page.setViewportSize({width:390,height:780});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(errors,[]);
  console.log('PASS: theme materials, light/dark/contrast, live overrides, reload persistence, reset, reduced motion and narrow viewport');
} finally {await browser?.close();await server.close()}
