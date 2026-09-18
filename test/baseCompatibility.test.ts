import test from 'node:test'
import assert from 'node:assert/strict'
import { parseBaseConfig, queryBase } from '../src/plugins/core/bases/baseQuery.ts'
import type { MetadataCache } from '../src/metadata/metadataCache.ts'

const metadata = {
  getFiles: () => ['work/Home.md', 'work/Project.md', 'other/Else.md'].map(path => ({
    path, stem: path.split('/').at(-1)!.slice(0, -3), extension: '.md', size: 10, mtime: Date.parse('2026-09-01T12:00:00'),
  })),
  get: (path: string) => ({ frontmatter: path.endsWith('Project.md') ? { 'project type': 'project', rating: 4, active: false, labels: ['a', 'b'] } : {}, tags: [], links: [] }),
  getBacklinksForFile: () => ({ sources: new Map() }),
} as unknown as MetadataCache

function query(filter: string, formulas: Record<string, string> = {}) {
  const config = parseBaseConfig(JSON.stringify({ filters: filter, formulas, views: [{ type: 'table', name: 'All', order: ['file.name', ...Object.keys(formulas).map(key => `formula.${key}`)] }] })).config!
  return queryBase(config, metadata, 0, '', 'work/Home.md')
}

test('bracket properties, source context and operator precedence work together', () => {
  const result = query('file.folder == this.file.folder && note["project type"] == "project" && !active && labels[1] == "b" && 2 + 3 * 4 == 14')
  assert.equal(result.error, null)
  assert.deepEqual(result.rows.map(row => row.file.name), ['Project'])
})

test('date constructors and lazy forward formula references evaluate correctly', () => {
  const result = query('rating >= 4 && file.mtime.date() == date("2026-09-01T12:00:00").date()', {
    first: 'formula.second + 1', second: 'if(rating > 0, rating * 2, 0)',
  })
  assert.equal(result.error, null)
  assert.equal(result.rows.length, 1)
  assert.equal(result.rows[0].formula.first, 9)
})

test('unknown built-in fields/functions and malformed expressions report errors even in an empty vault', () => {
  const empty = { ...metadata, getFiles: () => [] } as unknown as MetadataCache
  for (const expression of ['file.type == "project"', 'rating >=', 'foo(1)', 'file.mtime.format("YYYY")']) {
    const config = parseBaseConfig(JSON.stringify({ filters: expression })).config!
    assert.ok(queryBase(config, empty).error, expression)
  }
  assert.ok(parseBaseConfig('filters: {and: true}').error)
  assert.ok(query('true', { cyclic: 'formula.cyclic + 1' }).error?.includes('循环'))
  assert.equal(query('rating >= 4').rows.length, 1)
})
