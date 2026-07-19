import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EditorState } from '@codemirror/state'
import {
  indentListItem,
  outdentListItem,
} from '../src/plugins/core/editor/cm6/markdownShortcuts.ts'

function runCommand(doc, command, anchor = 0) {
  let state = EditorState.create({ doc, selection: { anchor } })
  const view = {
    get state() { return state },
    dispatch(transaction) { state = transaction.state },
  }
  return { handled: command(view), state: () => state }
}

test('Tab indents unordered and ordered Markdown list items', () => {
  for (const doc of ['- item', '* item', '+ item', '1. item', '2) item']) {
    const result = runCommand(doc, indentListItem)
    assert.equal(result.handled, true)
    assert.equal(result.state().doc.toString(), `  ${doc}`)
  }
})

test('Shift-Tab outdents a nested list item', () => {
  const result = runCommand('  - nested', outdentListItem, 4)
  assert.equal(result.handled, true)
  assert.equal(result.state().doc.toString(), '- nested')
})

test('Tab is not consumed outside Markdown list items', () => {
  const result = runCommand('plain paragraph', indentListItem, 3)
  assert.equal(result.handled, false)
  assert.equal(result.state().doc.toString(), 'plain paragraph')
})
