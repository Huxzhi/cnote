import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parser } from '@lezer/markdown'
import { mathParser } from '../src/lib/cm6/mathParser.ts'

const math = parser.configure(mathParser)
function nodes(text: string) {
  const found: string[] = []
  math.parse(text).iterate({ enter(node) { if (node.name.startsWith('Math')) found.push(node.name) } })
  return found
}
test('math parses inline, single-line display and multiline blocks as opaque nodes', () => {
  assert.deepEqual(nodes('Value $x_1 + y^2$ today\n\n$$x^2$$\n\n$$\n\\frac{a}{b}\n$$'), ['MathInline', 'MathBlock', 'MathBlock'])
  assert.deepEqual(nodes('text\n$$\nx\n$$'), ['MathBlock'])
})
test('math ignores code, escaped dollars, currency spacing and incomplete inline delimiters', () => {
  assert.deepEqual(nodes('`$x$`\n\n```tex\n$$x$$\n```\n\n\\$x\\$ and $5 and $10 and $unfinished'), [])
  assert.deepEqual(nodes('$$\nx'), ['MathUnclosed'])
})
