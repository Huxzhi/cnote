import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EditorState } from '@codemirror/state'
import { history, undo } from '@codemirror/commands'
import { chineseBracketsExtension } from '../src/plugins/core/editor/cm6/chineseBrackets.ts'

test('typed bracket pairs convert and preserve the caret and undo', () => {
  let state = EditorState.create({ extensions: [history(), chineseBracketsExtension(() => true)] })
  for (const char of '【【笔记】】') {
    const from = state.selection.main.head
    state = state.update({ changes: { from, insert: char }, selection: { anchor: from + char.length }, userEvent: 'input.type' }).state
    if (state.doc.length === 1) assert.equal(state.doc.toString(), '【')
  }
  assert.equal(state.doc.toString(), '[[笔记]]')
  assert.equal(state.selection.main.head, 6)
  assert.equal(undo({ state, dispatch: tr => { state = tr.state } }), true)
  assert.equal(state.doc.toString(), '')
})

test('paste, programmatic changes and uncommitted composition are not converted', () => {
  for (const userEvent of ['input.paste', undefined, 'input.type.compose']) {
    const state = EditorState.create({ extensions: chineseBracketsExtension(() => true) })
    assert.equal(state.update({ changes: { from: 0, insert: '【【】】' }, userEvent }).newDoc.toString(), '【【】】')
  }
})

test('setting is read dynamically and existing brackets are untouched', () => {
  let enabled = false
  let state = EditorState.create({ doc: '【【旧】】\n', extensions: chineseBracketsExtension(() => enabled) })
  state = state.update({ changes: { from: state.doc.length, insert: '【【' }, userEvent: 'input.type' }).state
  assert.equal(state.doc.toString(), '【【旧】】\n【【')
  enabled = true
  state = state.update({ changes: { from: state.doc.length, insert: '新】】' }, userEvent: 'input.type' }).state
  assert.equal(state.doc.toString(), '【【旧】】\n【【新]]')
})

test('read-only editors do not convert', () => {
  const state = EditorState.create({ extensions: [EditorState.readOnly.of(true), chineseBracketsExtension(() => true)] })
  assert.equal(state.update({ changes: { from: 0, insert: '【【' }, userEvent: 'input.type' }).newDoc.toString(), '【【')
})
