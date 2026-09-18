import test from 'node:test'
import assert from 'node:assert/strict'
import { parseBaseConfig, queryBase } from '../src/plugins/core/bases/baseQuery.ts'
import type { MetadataCache } from '../src/metadata/metadataCache.ts'

test('10k-file repeated searches reuse rows and avoid unused backlinks; revision invalidates cache', () => {
  let revision = 0
  let scans = 0
  let backlinks = 0
  const files = Array.from({ length: 10000 }, (_, i) => ({ path: `Note${i}.md`, stem: `Note${i}`, extension: '.md', name: `Note${i}.md`, size: 20, mtime: 100, kind: 'file' }))
  const metadata = {
    getQueryRevision: () => revision,
    getFiles: () => { scans++; return files },
    get: () => null,
    getBacklinksForFile: () => { backlinks++; return { sources: new Map() } },
  } as unknown as MetadataCache
  const config = parseBaseConfig('views:\n  - type: table\n    name: All\n    order: [file.name]').config!
  const start = performance.now()
  assert.equal(queryBase(config, metadata).total, 10000)
  assert.equal(queryBase(config, metadata, 0, 'Note9999').total, 1)
  assert.equal(scans, 1)
  assert.equal(backlinks, 0)
  revision++
  files.pop()
  assert.equal(queryBase(config, metadata, 0, 'Note9999').total, 0)
  assert.equal(scans, 2)
  console.log(`10k files / three queries: ${(performance.now() - start).toFixed(1)} ms`)
})
