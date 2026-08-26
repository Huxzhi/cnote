import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DragManager } from '../src/drag/DragManager.ts'
import {
  getDraggedVaultEntry,
  hasDraggedVaultEntry,
  setDraggedVaultEntry,
} from '../src/drag/vaultEntry.ts'
import { canMoveEntry } from '../src/fileManager.ts'

import { wikiLinkForPath } from '../src/plugins/core/editor/cm6/fileDropExtension.ts'
import {
  findAvailableName,
  withDefaultExtension,
} from '../src/vault/adapters/VaultAdapter.ts'

test('wikiLinkForPath creates path-based links and omits Markdown extension', () => {
  assert.equal(wikiLinkForPath('notes/topic.md'), '[[notes/topic]]')
  assert.equal(wikiLinkForPath('assets/photo.png'), '[[assets/photo.png]]')
})

test('wikiLinkForPath omits directories only when the short target is unique', () => {
  assert.equal(
    wikiLinkForPath('notes/topic.md', () => ({
      kind: 'resolved',
      path: 'notes/topic.md',
    })),
    '[[topic]]',
  )
  assert.equal(
    wikiLinkForPath('notes/topic.md', () => ({ kind: 'ambiguous' })),
    '[[notes/topic]]',
  )
  assert.equal(
    wikiLinkForPath('notes/topic.md', () => ({
      kind: 'resolved',
      path: 'archive/topic.md',
    })),
    '[[notes/topic]]',
  )
})

test('canMoveEntry rejects no-op moves and moving a folder into itself', () => {
  assert.equal(
    canMoveEntry({ kind: 'file', name: 'a.md', path: 'notes/a.md' }, 'archive'),
    true,
  )
  assert.equal(
    canMoveEntry({ kind: 'file', name: 'a.md', path: 'notes/a.md' }, 'notes'),
    false,
  )
  const folder = { kind: 'folder' as const, name: 'notes', path: 'notes' }
  assert.equal(canMoveEntry(folder, 'notes'), false)
  assert.equal(canMoveEntry(folder, 'notes/nested'), false)
})

test('dragover can read the in-page entry when DataTransfer data is protected', () => {
  const manager = new DragManager(null)
  const values = new Map()
  let protectedMode = false
  const transfer = {
    types: [],
    effectAllowed: 'none',
    setData(type, value) {
      if (!this.types.includes(type)) this.types.push(type)
      values.set(type, value)
    },
    getData(type) {
      return protectedMode ? '' : (values.get(type) ?? '')
    },
  }
  const entry = { kind: 'file', name: 'note.md', path: 'note.md' }
  setDraggedVaultEntry(manager, transfer, entry)
  protectedMode = true

  assert.equal(hasDraggedVaultEntry(manager, transfer), true)
  assert.deepEqual(getDraggedVaultEntry(manager, transfer), entry)

  manager.clearSession()
  assert.equal(getDraggedVaultEntry(manager, transfer), null)
})

test('dragging a Vault tree node serializes only non-circular entry identity', () => {
  const manager = new DragManager(null)
  const values = new Map()
  const transfer = {
    types: [],
    effectAllowed: 'none',
    setData(type, value) {
      if (!this.types.includes(type)) this.types.push(type)
      values.set(type, value)
    },
    getData(type) {
      return values.get(type) ?? ''
    },
  }
  const parent = {
    kind: 'folder',
    name: 'notes',
    path: 'notes',
    children: [],
    parent: null,
  }
  const entry = {
    kind: 'file',
    name: 'note.md',
    path: 'notes/note.md',
    parent,
  }
  parent.children.push(entry)

  assert.doesNotThrow(() => setDraggedVaultEntry(manager, transfer, entry))
  assert.deepEqual(getDraggedVaultEntry(manager, transfer), {
    kind: 'file',
    name: 'note.md',
    path: 'notes/note.md',
  })
})

test('findAvailableName increments a file name within the same folder', () => {
  const existing = new Set(['未命名.md', '未命名 2.md'])
  assert.equal(
    findAvailableName('未命名.md', (name) => existing.has(name)),
    '未命名 3.md',
  )
  assert.equal(
    findAvailableName('其他.md', (name) => existing.has(name)),
    '其他.md',
  )
})

test('withDefaultExtension adds Markdown only when a file has no suffix', () => {
  assert.equal(withDefaultExtension('笔记', 'md'), '笔记.md')
  assert.equal(withDefaultExtension('笔记.txt', 'md'), '笔记.txt')
})
