import test from 'node:test'
import assert from 'node:assert/strict'
import { parse } from 'yaml'
import { parseSimpleCondition, writeBaseFilters } from '../src/plugins/core/bases/baseFilterEditor.ts'

test('visual filters preserve other views, unknown options, formulas and comments', () => {
  const source = `# Keep comment
filters: 'file.ext == "md"'
formulas:
  price: 'price * 2'
views:
  - type: table
    name: First
    customOption: 42
    filters: 'note.type == "old"'
  - type: table
    name: Second
    filters: 'note.type == "other"'
`
  const local = { and: ['note.type == "project"', { not: ['status == "done"'] }] }
  const updated = writeBaseFilters(source, 'file.ext == "md"', local, 0)
  const config = parse(updated)
  assert.match(updated, /# Keep comment/)
  assert.equal(config.formulas.price, 'price * 2')
  assert.equal(config.views[0].customOption, 42)
  assert.deepEqual(config.views[0].filters, local)
  assert.equal(config.views[1].filters, 'note.type == "other"')
  const cleared = parse(writeBaseFilters(updated, undefined, undefined, 0))
  assert.equal(cleared.filters, undefined)
  assert.equal(cleared.views[0].filters, undefined)
  assert.equal(cleared.views[1].filters, 'note.type == "other"')
})

test('empty base can save a filter on its default view', () => {
  const config = parse(writeBaseFilters('', undefined, 'note.type == "project"', 0))
  assert.equal(config.views[0].filters, 'note.type == "project"')
})

test('simple controls distinguish literals from expressions', () => {
  assert.deepEqual(parseSimpleCondition('note.type == "project"'), {
    property: 'note.type', operator: '==', type: 'string', value: 'project',
  })
  assert.equal(parseSimpleCondition('rating >= 4')?.type, 'number')
  assert.equal(parseSimpleCondition('done == false')?.type, 'boolean')
  assert.equal(parseSimpleCondition('file.hasTag("book")')?.operator, 'hasTag')
  assert.equal(parseSimpleCondition('status.isEmpty()')?.operator, 'isEmpty')
  assert.equal(parseSimpleCondition('file.mtime > now() - "3d"'), null)
  assert.equal(parseSimpleCondition('note.type == other'), null)
})
