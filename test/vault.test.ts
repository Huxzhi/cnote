import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TestOpfsVault } from './support/opfs.ts'
import {
  basename,
  dirname,
  isValidName,
  joinPath,
  splitPath,
} from '../src/vault/adapters/VaultAdapter.ts'
test('path utils', () => {
  assert.equal(isValidName('a.md'), true)
  assert.equal(isValidName(''), false)
  assert.equal(isValidName('a/b'), false)
  assert.equal(isValidName('..'), false)
  assert.equal(isValidName('.'), false)

  assert.equal(joinPath('', 'a.md'), 'a.md')
  assert.equal(joinPath('dir', 'a.md'), 'dir/a.md')
  assert.equal(dirname('dir/sub/a.md'), 'dir/sub')
  assert.equal(dirname('a.md'), '')
  assert.equal(basename('dir/a.md'), 'a.md')
  assert.equal(basename('a.md'), 'a.md')
  assert.deepEqual(splitPath(''), [])
  assert.deepEqual(splitPath('a/b'), ['a', 'b'])
})

test('OpfsVault test fixture seeds files and parent folders', async () => {
  const v = new TestOpfsVault({ 'notes/sub/deep.md': 'x', 'top.md': 'y' })
  const root = await v.list('')
  assert.deepEqual(
    root.map((e) => [e.kind, e.name]),
    [
      ['folder', 'notes'],
      ['file', 'top.md'],
    ],
  )
  const notes = await v.list('notes')
  assert.deepEqual(
    notes.map((e) => e.path),
    ['notes/sub'],
  )
  assert.equal(await v.read('notes/sub/deep.md'), 'x')
})

test('list: one level only, folders first then files, name-sorted; missing dir rejects', async () => {
  const v = new TestOpfsVault({
    'b.md': '',
    'a.md': '',
    'z/f.md': '',
    'a/f.md': '',
  })
  const root = await v.list('')
  assert.deepEqual(
    root.map((e) => e.name),
    ['a', 'z', 'a.md', 'b.md'],
  )
  await assert.rejects(v.list('missing'))
})

test('read/write/stat', async () => {
  const v = new TestOpfsVault()
  await assert.rejects(v.read('a.md'))
  assert.equal(await v.stat('a.md'), null)
  await v.write('a.md', 'hello')
  assert.equal(await v.read('a.md'), 'hello')
  const st = await v.stat('a.md')
  assert.equal(st.kind, 'file')
  assert.equal(st.size, 5)
  assert.ok(st.mtime > 0)
  assert.equal((await v.stat('')).kind, 'folder')
  await assert.rejects(v.write('nodir/a.md', 'x')) // 父目录不存在
})

test('mkdir: creates, rejects duplicates and bad names', async () => {
  const v = new TestOpfsVault()
  await v.mkdir('docs')
  assert.equal((await v.stat('docs')).kind, 'folder')
  await assert.rejects(v.mkdir('docs'))
  await assert.rejects(v.mkdir('bad/../name'))
  await assert.rejects(v.mkdir('no-parent/child'))
})

test('rename file; rejects when target exists or source missing', async () => {
  const v = new TestOpfsVault({ 'a.md': 'A', 'b.md': 'B' })
  await v.rename('a.md', 'c.md')
  assert.equal(await v.read('c.md'), 'A')
  assert.equal(await v.stat('a.md'), null)
  await assert.rejects(v.rename('c.md', 'b.md')) // 目标已存在
  await assert.rejects(v.rename('ghost.md', 'x.md'))
})

test('rename folder moves all descendants', async () => {
  const v = new TestOpfsVault({ 'dir/a.md': '1', 'dir/sub/b.md': '2' })
  await v.rename('dir', 'renamed')
  assert.equal(await v.read('renamed/a.md'), '1')
  assert.equal(await v.read('renamed/sub/b.md'), '2')
  assert.equal(await v.stat('dir'), null)
})

test('remove: file, recursive folder, missing rejects, root rejects', async () => {
  const v = new TestOpfsVault({ 'a.md': '', 'dir/b.md': '', 'dir/sub/c.md': '' })
  await v.remove('a.md')
  assert.equal(await v.stat('a.md'), null)
  await v.remove('dir')
  assert.equal(await v.stat('dir'), null)
  assert.equal(await v.stat('dir/sub/c.md'), null)
  await assert.rejects(v.remove('ghost'))
  await assert.rejects(v.remove(''))
})

test('OpfsVault emits create/modify/delete/rename after successful ops only', async () => {
  const v = new TestOpfsVault({ 'a.md': 'A' })
  const events = []
  v.on('create', (p) => events.push(['create', p]))
  v.on('modify', (p) => events.push(['modify', p]))
  v.on('delete', (p) => events.push(['delete', p]))
  v.on('rename', (o, n) => events.push(['rename', o, n]))

  await v.write('b.md', 'new') // 不存在 → create
  await v.write('a.md', 'changed') // 已存在 → modify
  await v.mkdir('dir') // create
  await v.rename('b.md', 'dir/b.md') // rename
  await v.remove('a.md') // delete
  await v.remove('dir') // 递归删除只发一条（文件夹本身）
  assert.deepEqual(events, [
    ['create', 'b.md'],
    ['modify', 'a.md'],
    ['create', 'dir'],
    ['rename', 'b.md', 'dir/b.md'],
    ['delete', 'a.md'],
    ['delete', 'dir'],
  ])

  // 失败的操作不发事件
  await assert.rejects(v.remove('ghost'))
  await assert.rejects(v.rename('ghost', 'x.md'))
  assert.equal(events.length, 6)
})
