import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'
const { chromium } = await import(pathToFileURL(process.argv[2]).href)
const server = await createServer({server:{host:'127.0.0.1',port:4185,strictPort:true}})
let browser
try {
  await server.listen()
  browser = await chromium.launch({headless:true,executablePath:process.argv[3]})
  const page = await browser.newPage()
  await page.goto('http://127.0.0.1:4185')
  await page.evaluate(async()=>{
    const {watchIndexingNotice} = await import('/src/components/IndexingNotice.ts')
    window.progress = {initialized:false,phase:'scanning',remainingScanFiles:100,pendingUpdates:1,pendingLinkSources:0}
    window.stopProgress = watchIndexingNotice(()=>window.progress)
  })
  assert.equal(await page.locator('.notice').count(),0)
  await page.locator('.notice').filter({hasText:'待扫描 100'}).waitFor()
  await page.evaluate(()=>{
    window.originalNotice = document.querySelector('.notice')
    Object.assign(window.progress,{phase:'resolving',remainingScanFiles:0,pendingLinkSources:50})
  })
  await page.waitForFunction(()=>document.querySelector('.notice')?.textContent.includes('待解析来源 50'))
  assert.equal(await page.evaluate(()=>document.querySelector('.notice')===window.originalNotice),true)
  await page.locator('.notice').click()
  await page.waitForTimeout(800)
  assert.equal(await page.locator('.notice').count(),0)
  await page.evaluate(()=>Object.assign(window.progress,{phase:'idle',initialized:true,pendingUpdates:0,pendingLinkSources:0}))
  await page.waitForTimeout(300)
  await page.evaluate(()=>Object.assign(window.progress,{phase:'scanning',remainingScanFiles:20,pendingUpdates:1}))
  await page.locator('.notice').filter({hasText:'待扫描 20'}).waitFor()
  await page.evaluate(()=>Object.assign(window.progress,{phase:'idle',remainingScanFiles:0,pendingUpdates:0}))
  await page.locator('.notice').filter({hasText:'索引更新完成'}).waitFor()
  await page.locator('.notice').waitFor({state:'detached'})
  await page.evaluate(()=>Object.assign(window.progress,{phase:'resolving',pendingLinkSources:100}))
  await page.locator('.notice').waitFor()
  await page.evaluate(()=>window.stopProgress())
  assert.equal(await page.locator('.notice').count(),0)
  await page.waitForTimeout(800)
  assert.equal(await page.locator('.notice').count(),0)
  console.log('PASS: delayed progress, in-place updates, dismissal, completion and lifecycle cleanup')
} finally { await browser?.close(); await server.close() }
