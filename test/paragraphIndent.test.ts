import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EditorState, EditorSelection } from '@codemirror/state'
import { paragraphIndentChange } from '../src/plugins/core/editor/cm6/paragraphIndent.ts'

test('paragraph Tab inserts configured spaces at caret and moves caret', () => {
  for (const size of [2, 4] as const) {
    const state = EditorState.create({ doc: '前后', selection: { anchor: 1 } })
    const next = state.update(paragraphIndentChange(state, size)!).state
    assert.equal(next.doc.toString(), '前' + ' '.repeat(size) + '后')
    assert.equal(next.selection.main.head, 1 + size)
  }
})

test('multiline selection indents once per line, excluding next line at selection end', () => {
  const state = EditorState.create({ doc: 'one\ntwo\nthree', selection: { anchor: 0, head: 8 } })
  const next = state.update(paragraphIndentChange(state, 4)!).state
  assert.equal(next.doc.toString(), '    one\n    two\nthree')
  const back = next.update(paragraphIndentChange(next, 4, true)!).state
  assert.equal(back.doc.toString(), state.doc.toString())
})

test('outdent handles partial spaces and tabs; disabled and read-only do not edit', () => {
  for (const input of ['  text', '\ttext']) {
    const state = EditorState.create({ doc: input })
    assert.equal(state.update(paragraphIndentChange(state, 4, true)!).newDoc.toString(), 'text')
  }
  assert.equal(paragraphIndentChange(EditorState.create(), 0), null)
  assert.equal(paragraphIndentChange(EditorState.create({ extensions: EditorState.readOnly.of(true) }), 4), null)
})

test('multiple cursors preserve each caret after inserting spaces', () => {
  const state = EditorState.create({ doc: 'a\nb', selection: EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(3)]), extensions: EditorState.allowMultipleSelections.of(true) })
  const next = state.update(paragraphIndentChange(state, 2)!).state
  assert.equal(next.doc.toString(), 'a  \nb  ')
  assert.deepEqual(next.selection.ranges.map(range => range.head), [3, 7])
})
