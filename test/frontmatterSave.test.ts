import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EditorState } from '@codemirror/state'
import {
  frontmatterStateField,
} from '../src/lib/cm6/frontmatterState.ts'
import {
  frontmatterSaveSync,
  managedFrontmatterChanges,
  applyManagedFrontmatter,
} from '../src/plugins/core/editor/cm6/frontmatterSave.ts'
import { dateFromFilePrefix } from '../src/metadata/fileDate.ts'
import { normalizeDateIgnoredFolders } from '../src/settings/managedDates.ts'

const now = new Date(2026, 6, 19, 16, 30)

test('automatic frontmatter updates keep first-body cursors and skip unchanged timestamps', () => {
  for (const doc of ['Body', '---\ncreated: old\nupdated: old\n---\n\nBody']) {
    let state = stateWithFrontmatter(doc, doc.indexOf('Body'))
    let dispatches = 0
    const view = { get state() { return state }, dispatch(spec) { dispatches++; state = state.update(spec).state } }
    assert.equal(applyManagedFrontmatter(view, 'Note.md', now), true)
    assert.equal(state.selection.main.head, state.doc.toString().indexOf('Body'))
    assert.equal(applyManagedFrontmatter(view, 'Note.md', now), false)
    assert.equal(dispatches, 1)
    assert.equal(applyManagedFrontmatter(view, 'Note.md', new Date(2026, 6, 19, 16, 31)), true)
    assert.equal(state.selection.main.head, state.doc.toString().indexOf('Body'))
  }
})

test('ignored folders preserve template frontmatter and match whole root-relative folder paths', () => {
  const folders = normalizeDateIgnoredFolders([' /Templates/ ', '资源\\模板', 'Templates', '', '../bad', '/', '*.md', null])
  assert.deepEqual(folders, ['Templates', '资源/模板'])
  for (const doc of ['# Template', '---\ncreated: "{{date}}"\nupdated: old\ndated: placeholder\n---\n\nBody']) {
    const state = stateWithFrontmatter(doc)
    for (const path of ['Templates/20261022.md', 'Templates/nested/note.md', '资源/模板/笔记.md']) {
      assert.deepEqual(managedFrontmatterChanges(state, path, now, folders), [])
    }
    for (const path of ['Templates-other/note.md', 'Other/Templates/note.md', 'Note.md']) {
      assert.ok(managedFrontmatterChanges(state, path, now, folders).length > 0)
    }
    assert.ok(managedFrontmatterChanges(state, 'Templates/note.md', now, []).length > 0)
  }
})

function stateWithFrontmatter(doc, anchor = 0) {
  return EditorState.create({
    doc,
    selection: { anchor },
    extensions: [frontmatterStateField],
  })
}

test('frontmatterStateField exposes parsed values and source ranges', () => {
  const state = stateWithFrontmatter(
    '---\ntitle: Note\nupdated: old\ntags:\n  - one\n---\nBody',
  )
  const frontmatter = state.field(frontmatterStateField)
  assert.equal(frontmatter.fields.title, 'Note')
  assert.deepEqual(frontmatter.fields.tags, ['one'])
  assert.equal(
    state.sliceDoc(
      frontmatter.fieldRanges.get('updated').from,
      frontmatter.fieldRanges.get('updated').to,
    ),
    'updated: old',
  )
})

test('managed frontmatter changes update CM state and preserve the body cursor', () => {
  const doc = '---\ntitle: Note\nupdated: old\n---\nBody text'
  const state = stateWithFrontmatter(doc, doc.indexOf('text'))
  const transaction = state.update({
    changes: managedFrontmatterChanges(
      state,
      '20260720 Note.md',
      now,
    ),
    annotations: frontmatterSaveSync.of(true),
  })
  const next = transaction.state
  assert.equal(next.selection.main.head, next.doc.toString().indexOf('text'))
  assert.match(next.doc.toString(), /created: 2026-07-19T16:30/)
  assert.match(next.doc.toString(), /updated: 2026-07-19T16:30/)
  assert.match(next.doc.toString(), /dated: 2026-07-20/)
  assert.equal(transaction.annotation(frontmatterSaveSync), true)
})

test('managed frontmatter changes create a block in an unadorned document', () => {
  const state = stateWithFrontmatter('Body', 4)
  const next = state.update({
    changes: managedFrontmatterChanges(state, 'Note.md', now),
  }).state
  assert.equal(
    next.doc.toString(),
    '---\ncreated: 2026-07-19T16:30\nupdated: 2026-07-19T16:30\n---\n\nBody',
  )
  assert.equal(next.selection.main.head, next.doc.length)
})

test('managed frontmatter save formats YAML and keeps one blank line before body', () => {
  const state = stateWithFrontmatter(
    '---\ntitle:   Note\ntags:\n - one\nupdated: old\n---\n\n\nBody',
  )
  const next = state.update({
    changes: managedFrontmatterChanges(state, 'Note.md', now),
  }).state.doc.toString()

  assert.equal(
    next,
    [
      '---',
      'title: Note',
      'tags:',
      '  - one',
      'updated: 2026-07-19T16:30',
      'created: 2026-07-19T16:30',
      '---',
      '',
      'Body',
    ].join('\n'),
  )
})

test('date prefixes accept dashed and compact forms and reject invalid dates', () => {
  assert.equal(dateFromFilePrefix('2026-07-20 daily.md'), '2026-07-20')
  assert.equal(dateFromFilePrefix('folder/20260720.md'), '2026-07-20')
  assert.equal(dateFromFilePrefix('2026-02-30.md'), null)
  assert.equal(dateFromFilePrefix('note-20260720.md'), null)
})
