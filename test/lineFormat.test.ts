import assert from 'node:assert/strict'
import { test } from 'node:test'
import { linePrefixChange } from '../src/plugins/core/editor/cm6/lineFormat.ts'

function applyPrefix(text: string, prefix: string): string {
  const change = linePrefixChange(text, prefix)
  return `${text.slice(0, change.from)}${change.insert}${text.slice(change.to)}`
}

test('list format changes preserve spaces and tab indentation', () => {
  assert.equal(applyPrefix('    - nested', '- [ ] '), '    - [ ] nested')
  assert.equal(applyPrefix('\t* nested', '1. '), '\t1. nested')
  assert.equal(applyPrefix('  3) nested', '- '), '  - nested')
})

test('task format changes replace the complete previous list marker', () => {
  assert.equal(applyPrefix('  - [x] finished', '- '), '  - finished')
  assert.equal(applyPrefix('  2. [/] active', '- [ ] '), '  - [ ] active')
  assert.equal(applyPrefix('  - [ ] todo', '1. '), '  1. todo')
  assert.equal(applyPrefix('  - [ ]', '- [ ] '), '  ')
})

test('removing or toggling a block format keeps indentation', () => {
  assert.equal(applyPrefix('    - item', ''), '    item')
  assert.equal(applyPrefix('    plain', '- '), '    - plain')
  assert.equal(applyPrefix('    - item', '- '), '    item')
})
