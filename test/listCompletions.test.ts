import { CompletionContext } from '@codemirror/autocomplete'
import { EditorState } from '@codemirror/state'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { listsField } from '../src/lib/cm6/listsField.ts'
import { editorMarkdownSyntaxExtension } from '../src/lib/cm6/parseMarkdown.ts'
import {
  fieldCompletionSource,
  valueCompletionSource,
} from '../src/plugins/core/editor/cm6/listCompletions.ts'

test('task inline field completion includes area and project', () => {
  const state = EditorState.create({ doc: '- [ ] 新任务 [a' })
  const context = new CompletionContext(state, state.doc.length, false)
  const result = fieldCompletionSource(context)

  assert.ok(result)
  assert.deepEqual(
    result.options.map((option) => option.label),
    ['area', 'project', 'due', 'completion', 'priority'],
  )
})

test('task inline field completion includes keys derived by MetadataCache', () => {
  const state = EditorState.create({ doc: '- [ ] 新任务 [o' })
  const context = new CompletionContext(state, state.doc.length, false)
  const result = fieldCompletionSource(context, () => ['owner', 'project'])

  assert.ok(result)
  assert.deepEqual(
    result.options.map((option) => option.label),
    ['area', 'project', 'due', 'completion', 'priority', 'owner'],
  )
})

test('area value completion combines cached and unsaved document values', () => {
  const state = EditorState.create({
    doc: [
      '- [ ] 已有任务 [area:: 中日班级管理]',
      '- [ ] 新任务 [area:: 中',
    ].join('\n'),
    extensions: [editorMarkdownSyntaxExtension, listsField],
  })
  const context = new CompletionContext(state, state.doc.length, false)
  const result = valueCompletionSource(
    context,
    () => ['教学管理', '中日班级管理'],
  )

  assert.ok(result)
  assert.deepEqual(
    result.options.map((option) => option.label),
    ['教学管理', '中日班级管理'],
  )
})

test('custom property value completion uses cached values', () => {
  const state = EditorState.create({
    doc: '- [ ] 新任务 [owner:: 张',
    extensions: [editorMarkdownSyntaxExtension, listsField],
  })
  const context = new CompletionContext(state, state.doc.length, false)
  const result = valueCompletionSource(
    context,
    (property) => property === 'owner' ? ['张老师', '李老师'] : [],
  )

  assert.ok(result)
  assert.deepEqual(
    result.options.map((option) => option.label),
    ['李老师', '张老师'],
  )
})

test('task fields preserve a wiki link as the complete project value', () => {
  const state = EditorState.create({
    doc: '- [ ] 跟进 [project:: [[回国日期统计]]]',
    extensions: [editorMarkdownSyntaxExtension, listsField],
  })

  assert.equal(
    state.field(listsField)[0]?.fields.project,
    '[[回国日期统计]]',
  )
})
