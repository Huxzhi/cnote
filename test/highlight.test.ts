import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parser } from '@lezer/markdown'
import { highlightParser, highlightColorPrefix } from '../src/lib/cm6/highlightParser.ts'
import { mathParser } from '../src/lib/cm6/mathParser.ts'
const syntax = parser.configure([highlightParser, mathParser])
test('highlight supports nested formatting and ignores escaped, code, math and unmatched markers', () => {
  const tree = syntax.parse('==hello **bold**== and ==中文==\n\n`==code==` $a==b$\n\n```\n==code==\n```\n\n\\=\\=escaped\\=\\= and ==unclosed')
  let count = 0, bold = 0
  tree.iterate({ enter(node) { if (node.name === 'Highlight') count++; if (node.name === 'StrongEmphasis') bold++ } })
  assert.equal(count, 2)
  assert.equal(bold, 1)
})

test('Obsidian color prefixes support six colors and preserve UTF-16 offsets', () => {
  for (const [emoji, color] of [['🔴', 'red'], ['🟠', 'orange'], ['🟡', 'yellow'], ['🟢', 'green'], ['🔵', 'blue'], ['🟣', 'purple']]) {
    assert.deepEqual(highlightColorPrefix(emoji + '文字'), { color, length: 2 })
    assert.deepEqual(highlightColorPrefix(emoji + '\uFE0F文字'), { color, length: 3 })
  }
  for (const text of ['普通', ' 🔴文字', '文字🔴', '🟤文字', '\\🔴文字', '']) assert.equal(highlightColorPrefix(text), null)
})

test('colored highlights keep inline formatting and exclude code, math and escapes', () => {
  const source = '==🔴**重点**== ==🟢完成== ==🔴==\n\n`==🔵code==` $==🟠math==$\n\n```\n==🟣code==\n```\n\n\\=\\=🔴escaped=='
  const colors: string[] = []
  syntax.parse(source).iterate({ enter(node) {
    if (node.name === 'Highlight') colors.push(highlightColorPrefix(source.slice(node.from + 2, node.to - 2))!.color)
  } })
  assert.deepEqual(colors, ['red', 'green', 'red'])
})
