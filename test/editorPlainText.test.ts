import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EditorState } from '@codemirror/state'
import { markdown } from '@codemirror/lang-markdown'
import { continueJournalPrefix } from '../src/plugins/core/editor/cm6/markdownShortcuts.ts'

function enter(doc: string, anchor = doc.length) {
  let state = EditorState.create({ doc, selection: { anchor }, extensions: [markdown()] })
  const handled = continueJournalPrefix({
    get state() { return state },
    dispatch(transaction) { state = transaction.state },
  } as never)
  return { handled, text: state.doc.toString() }
}

test('Enter continues journal prefixes, preserves indentation and exits empty lines', () => {
  for (const prefix of ['- - ', '- = ', '- ~ ', '  - = ', '- - ~ ']) {
    assert.deepEqual(enter(`${prefix}内容`), { handled: true, text: `${prefix}内容\n${prefix}` })
    assert.deepEqual(enter(prefix), { handled: true, text: prefix.startsWith('  ') ? prefix.slice(2) : '' })
  }
  assert.deepEqual(enter('- = abcd', 6), { handled: true, text: '- = ab\n- = cd' })
  assert.equal(enter('- normal').handled, false)
  assert.equal(enter('```\n- = code\n```', 12).handled, false)
})
