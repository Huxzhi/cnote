// Run pnpm build first, then pass the Playwright module and Chrome executable paths.
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { preview } from 'vite'

const { chromium } = await import(pathToFileURL(process.argv[2]).href)
const server = await preview({ preview: { host: '127.0.0.1', port: 4189, strictPort: true } })
let browser
try {
  browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
  const context = await browser.newContext()
  const githubRequests = []
  context.on('request', request => {
    if (/^https?:\/\/([^/]+\.)?(github\.com|githubusercontent\.com)\//i.test(request.url()))
      githubRequests.push(request.url())
  })
  const page = await context.newPage()
  await page.goto(server.resolvedUrls.local[0])
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await context.setOffline(true)
  await page.reload()
  const create = page.getByRole('button', { name: '新建', exact: true })
  await page.locator('.vault-gate__input').fill('My Notes')

  // Fail one directory creation partway through. The same form must resume this vault.
  await page.evaluate(() => {
    const proto = FileSystemDirectoryHandle.prototype
    const original = proto.getDirectoryHandle
    proto.getDirectoryHandle = async function (name, options) {
      if (name === 'Views' && options?.create) {
        proto.getDirectoryHandle = original
        throw new Error('模拟存储中断')
      }
      return original.call(this, name, options)
    }
  })
  await create.click()
  await page.getByText('模拟存储中断', { exact: true }).waitFor()
  await create.click()
  await page.locator('.file-tree__toolbar').waitFor()
  await page.getByText('从一条笔记开始', { exact: false }).first().waitFor()

  const notesRoot = new URL('../src/demo-notes/', import.meta.url)
  const paths = globSync('**/*.{md,base,canvas}', { cwd: notesRoot }).map(path => path.replaceAll('\\', '/'))
  const actual = await page.evaluate(async paths => {
    const storage = await navigator.storage.getDirectory()
    const managed = await storage.getDirectoryHandle('cnote-vaults')
    const vault = await managed.getDirectoryHandle('My Notes')
    const files = {}
    for (const path of paths) {
      const parts = path.split('/')
      const filename = parts.pop()
      let parent = vault
      for (const part of parts) parent = await parent.getDirectoryHandle(part)
      const file = await (await parent.getFileHandle(filename)).getFile()
      files[path] = await file.text()
    }
    return { files, names: await Array.fromAsync(managed.keys()) }
  }, paths)
  assert.deepEqual(actual.names, ['My Notes'])
  for (const path of paths) {
    const expected = readFileSync(new URL(path, notesRoot), 'utf8')
    assert.equal(actual.files[path].replaceAll('\r\n', '\n'), expected.replaceAll('\r\n', '\n'), path)
  }

  // Make changes to two inactive notes and reopen the same vault offline.
  await page.evaluate(async () => {
    const storage = await navigator.storage.getDirectory()
    const managed = await storage.getDirectoryHandle('cnote-vaults')
    const vault = await managed.getDirectoryHandle('My Notes')
    const notes = await vault.getDirectoryHandle('Notes')
    const writer = await (await notes.getFileHandle('Reading-Card.md')).createWritable()
    await writer.write('# My reading card')
    await writer.close()
    await notes.removeEntry('Reading-Workflow.md')
  })
  await page.reload()
  await page.locator('.file-tree__toolbar').waitFor()
  await page.locator('.file-tree__row[data-path="Notes"]').click()
  await page.locator('.file-tree__row[data-path="Notes/Reading-Card.md"]').click()
  await page.getByText('My reading card', { exact: false }).first().waitFor()
  assert.equal(await page.locator('.file-tree__row[data-path="Notes/Reading-Workflow.md"]').count(), 0)
  assert.deepEqual(githubRequests, [])
  console.log(`PASS: offline OPFS creation, same-name retry, ${paths.length} bundled files, Home navigation, persisted edits/deletion, zero GitHub requests`)
} finally {
  await browser?.close()
  await new Promise(resolve => server.httpServer.close(resolve))
}
