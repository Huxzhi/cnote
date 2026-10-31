import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EditorState } from '@codemirror/state'
import { markdown } from '@codemirror/lang-markdown'
import { mathParser } from '../src/lib/cm6/mathParser.ts'
import { coloredEmphasisExtension } from '../src/plugins/core/editor/cm6/coloredEmphasis.ts'

function decorations(doc: string, preview = true, anchor = doc.length) {
  const extension = coloredEmphasisExtension(preview)
  const state = EditorState.create({ doc, selection: { anchor }, extensions: [markdown({ extensions: [mathParser] }), extension] })
  const items: { from: number; to: number; spec: any }[] = []
  state.field(extension[0]).between(0, doc.length, (from, to, value) => items.push({ from, to, spec: value.spec }))
  return items
}

test('colored bold uses six colors and hides only prefix in preview', () => {
  for (const [emoji, color] of [['🔴', 'red'], ['🟠', 'orange'], ['🟡', 'yellow'], ['🟢', 'green'], ['🔵', 'blue'], ['🟣', 'purple']]) {
    const items = decorations(`**${emoji}正文**`)
    assert.ok(items.some(item => item.from === 4 && item.to === 6 && item.spec.attributes?.['data-strong-color'] === color))
    assert.ok(items.some(item => item.from === 2 && item.to === 4 && !item.spec.class))
  }
})

test('editing reveals color prefix while retaining colored text', () => {
  const items = decorations('**🔴正文**', false, 5)
  assert.equal(items.length, 1)
  assert.equal(items[0].spec.attributes['data-strong-color'], 'red')
})

test('ordinary bold, misplaced emoji, code, math and frontmatter remain untouched', () => {
  for (const source of ['**普通**', '**正文🔴**', '**🟤正文**', '`**🔴code**`', '```\n**🔴code**\n```', '$**🔴math**$', '---\nvalue: **🔴yaml**\n---']) {
    assert.deepEqual(decorations(source), [], source)
  }
})

test('underscore bold, nested italic, variation selector and empty body are safe', () => {
  assert.ok(decorations('__🔴*正文*__').some(item => item.spec.class?.includes('red')))
  assert.ok(decorations('**🔴\uFE0F正文**').some(item => item.from === 5 && item.spec.class))
  assert.equal(decorations('**🔴**').length, 1)
})
