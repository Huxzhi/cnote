import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parser } from '@lezer/markdown'
import { highlightParser } from '../src/lib/cm6/highlightParser.ts'
import { mathParser } from '../src/lib/cm6/mathParser.ts'
const syntax = parser.configure([highlightParser, mathParser])
test('highlight supports nested formatting and ignores escaped, code, math and unmatched markers', () => {
  const tree = syntax.parse('==hello **bold**== and ==中文==\n\n`==code==` $a==b$\n\n```\n==code==\n```\n\n\\=\\=escaped\\=\\= and ==unclosed')
  let count = 0, bold = 0
  tree.iterate({ enter(node) { if (node.name === 'Highlight') count++; if (node.name === 'StrongEmphasis') bold++ } })
  assert.equal(count, 2)
  assert.equal(bold, 1)
})
