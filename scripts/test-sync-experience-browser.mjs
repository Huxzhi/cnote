import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'
const { chromium } = await import(pathToFileURL(process.argv[2]).href)
const server = await createServer({ server: { host: '127.0.0.1', port: 4178, strictPort: true } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('http://127.0.0.1:4178')
  await page.locator('.vault-gate__input').fill('BackupTest')
  await page.locator('.vault-gate__create button').click()
  await page.locator('.file-tree__toolbar').waitFor()
  await page.evaluate(async () => {
    const app = window.cnoteApp
    await app.vault.write('笔记.md', 'Saved local text')
    await app.vault.write('.cnote/backup-fixture.json', '{"test":true}')
    window.remoteReads = 0
    app.adapter.setRemoteSource({ id: 'test', readOnly: true,
      listFiles: async () => [{path:'remote.md',size:20,revision:'v1'}],
      readFile: async () => { window.remoteReads++; throw new Error('Must not fetch remote content') },
    })
    await app.vault.refreshFileTree()
    const tab = app.settings.listSettingTabs().find(tab => tab.id === 'sync')
    tab.display()
    document.body.append(tab.containerEl)
  })
  await page.getByText(/已下载.*仅远端 1.*未上传修改/).waitFor()
  const downloaded = page.waitForEvent('download')
  await page.getByRole('button', {name:'导出 ZIP', exact:true}).click()
  const download = await downloaded
  const stream = await download.createReadStream()
  const parts = []
  for await (const part of stream) parts.push(part)
  const zip = Buffer.concat(parts)
  const entries = new Map()
  for (let offset = 0; zip.readUInt32LE(offset) === 0x04034b50;) {
    const size = zip.readUInt32LE(offset + 18)
    const nameSize = zip.readUInt16LE(offset + 26)
    const extraSize = zip.readUInt16LE(offset + 28)
    const name = zip.subarray(offset + 30, offset + 30 + nameSize).toString('utf8')
    const start = offset + 30 + nameSize + extraSize
    entries.set(name, zip.subarray(start, start + size).toString('utf8'))
    offset = start + size
  }
  assert.equal(entries.get('vault/笔记.md'), 'Saved local text')
  assert.equal(entries.get('vault/.cnote/backup-fixture.json'), '{"test":true}')
  assert.equal(entries.has('vault/remote.md'), false)
  assert.ok(JSON.parse(entries.get('backup-manifest.json')).remoteOnly.includes('remote.md'))
  assert.equal(await page.evaluate(() => window.remoteReads), 0)
  assert.deepEqual(errors, [])
  console.log('PASS: sync status, ZIP export includes hidden config, skips remote bodies, preserves UTF-8 files')
} finally { await browser?.close(); await server.close() }
