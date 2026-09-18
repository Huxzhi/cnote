import test from 'node:test'
import assert from 'node:assert/strict'
import { parse } from 'yaml'
import { appendBaseView } from '../src/plugins/core/bases/baseViewEditor.ts'

test('adding a view preserves global filters and existing views without copying their filters', () => {
  const source = '# Keep\nfilters: file.ext == "md"\nviews:\n  - type: table\n    name: Original\n    filters: note.type == "project"\n    customOption: 42\n'
  const result = appendBaseView(source, ' New ', 'list')
  const config = parse(result)
  assert.match(result, /# Keep/)
  assert.equal(config.filters, 'file.ext == "md"')
  assert.equal(config.views[0].customOption, 42)
  assert.equal(config.views[0].filters, 'note.type == "project"')
  assert.deepEqual(config.views[1], { type: 'list', name: 'New', order: ['file.name'] })
  assert.throws(() => appendBaseView(result, ' New ', 'table'), /已存在/)
  assert.throws(() => appendBaseView(result, ' ', 'table'), /名称/)
})

test('adding a view materializes the empty base default and refuses malformed view data', () => {
  assert.equal(parse(appendBaseView('', 'New', 'table')).views[0].name, 'List')
  assert.throws(() => appendBaseView('views: {}', 'New', 'table'), /列表/)
})
