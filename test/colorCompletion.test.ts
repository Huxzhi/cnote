import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EditorState } from '@codemirror/state'
import { CompletionContext } from '@codemirror/autocomplete'
import { markdown } from '@codemirror/lang-markdown'
import { highlightParser } from '../src/lib/cm6/highlightParser.ts'
import { mathParser } from '../src/lib/cm6/mathParser.ts'
import { colorCompletionSource } from '../src/plugins/core/editor/cm6/colorCompletion.ts'

function context(source: string) {
  const pos = source.indexOf('|'), doc = source.replace('|', '')
  const state = EditorState.create({ doc, selection: { anchor: pos }, extensions: markdown({ extensions: [highlightParser, mathParser] }) })
  return new CompletionContext(state, pos, false)
}

test('both opening delimiters offer six colors and respect highlight setting', () => {
  for (const source of ['==|', '**|']) {
    const result = colorCompletionSource(context(source))!
    assert.equal(result.options.length, 6)
    assert.equal(result.from, 2)
    assert.equal(result.options[0].label, '🔴 红色')
  }
  assert.equal(colorCompletionSource(context('==|'), false), null)
  assert.ok(colorCompletionSource(context('**|'), false))
})

test('text, closing delimiters, escapes, code, frontmatter and math do not trigger', () => {
  for (const source of ['**正文**|', '==正文==|', '**文|', '==🔴|', '\\**|', '***|', '===|', '`**|`', '```\n==|\n```', '---\nfield: **|\n---', '$**|$']) {
    assert.equal(colorCompletionSource(context(source)), null, source)
  }
})

test('selection inserts emoji and missing closer, leaving caret before closing delimiter', () => {
  for (const source of ['**|', '**|**', '**|原文**', '==|', '==|==', '==|原文==']) {
    const ctx = context(source), result = colorCompletionSource(ctx)!
    let state = ctx.state
    const option = result.options[0]
    assert.equal(typeof option.apply, 'function')
    option.apply({ state, dispatch(spec) { state = state.update(spec).state } }, option, ctx.pos, ctx.pos)
    const marker = source.slice(0, 2)
    assert.equal(state.doc.toString(), marker + '🔴' + (source.includes('原文') ? '原文' : '') + marker)
    assert.equal(state.selection.main.head, 4)
  }
})
