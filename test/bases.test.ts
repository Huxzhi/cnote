import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseBaseConfig,
  queryBase,
} from '../src/plugins/core/bases/baseQuery.ts'
import type {
  CachedFile,
  CachedMarkdown,
  MetadataCache,
} from '../src/metadata/metadataCache.ts'

test('parseBaseConfig accepts Obsidian-style nested YAML', () => {
  const result = parseBaseConfig(`
filters:
  and:
    - file.ext == "md"
    - file.hasTag("book")
properties:
  rating:
    displayName: Rating
views:
  - type: list
    name: Reading
    limit: 20
    filters:
      not:
        - status == "done"
    order:
      - file.name
      - rating
    sort:
      - property: rating
        direction: DESC
`)

  assert.equal(result.error, null)
  assert.equal(result.config?.views[0].name, 'Reading')
  assert.equal(result.config?.views[0].type, 'list')
  assert.equal(result.config?.views[0].limit, 20)
  assert.deepEqual(result.config?.views[0].order, ['file.name', 'rating'])
  assert.deepEqual(result.config?.views[0].sort, [
    { property: 'rating', direction: 'DESC' },
  ])
  assert.equal(result.config?.properties.rating.displayName, 'Rating')
})

test('queryBase filters, sorts and limits metadata rows', () => {
  const files: CachedFile[] = [
    file('books/Alpha.md'),
    file('books/Beta.md'),
    file('notes/Other.md'),
  ]
  const markdown = new Map<string, CachedMarkdown>([
    [
      'books/Alpha.md',
      note('books/Alpha.md', {
        status: 'reading',
        rating: 4,
        tags: ['book'],
      }),
    ],
    [
      'books/Beta.md',
      note('books/Beta.md', {
        status: 'reading',
        rating: 5,
        tags: ['book'],
      }),
    ],
    [
      'notes/Other.md',
      note('notes/Other.md', {
        status: 'done',
        rating: 10,
        tags: ['note'],
      }),
    ],
  ])
  const metadata = {
    getFiles: () => files,
    getFileCache: (path: string) => markdown.get(path) ?? null,
    getBacklinksForFile: () => ({ target: '', sources: new Map() }),
  } as unknown as MetadataCache
  const parsed = parseBaseConfig(`
filters:
  and:
    - file.inFolder("books")
    - file.hasTag("book")
views:
  - type: list
    name: Reading
    limit: 1
    filters:
      and:
        - status != "done"
    order: [file.name, rating]
    sort:
      - property: rating
        direction: DESC
`)

  assert.ok(parsed.config)
  const result = queryBase(parsed.config, metadata)
  assert.equal(result.error, null)
  assert.equal(result.total, 2)
  assert.equal(result.rows.length, 1)
  assert.equal(result.rows[0].file.name, 'Beta')
})

test('parseBaseConfig reports invalid YAML without throwing', () => {
  const result = parseBaseConfig('views: [')
  assert.equal(result.config, null)
  assert.match(result.error ?? '', /flow sequence|end of the stream/i)
})

test('an empty .base file uses the default list view', () => {
  const result = parseBaseConfig('')
  assert.equal(result.error, null)
  assert.equal(result.config?.views[0].type, 'list')
  assert.deepEqual(result.config?.views[0].order, ['file.name'])
})

test('real Base config supports date durations, ISO sorting and backlinks', () => {
  const now = Date.now()
  const files = [
    file('Recent.md', now - 12 * 60 * 60 * 1000),
    file('Yesterday.md', now - 24 * 60 * 60 * 1000),
    file('Old.md', now - 4 * 24 * 60 * 60 * 1000),
  ]
  const markdown = new Map<string, CachedMarkdown>([
    [
      'Recent.md',
      note('Recent.md', {
        updated: '2026-08-05T09:00:00+09:00',
        tags: ['work', 'recent'],
      }),
    ],
    [
      'Yesterday.md',
      note('Yesterday.md', {
        updated: '2026-08-04T09:00:00+09:00',
        tags: ['work'],
      }),
    ],
    [
      'Old.md',
      note('Old.md', {
        updated: '2026-08-01T09:00:00+09:00',
        tags: ['archive'],
      }),
    ],
  ])
  const backlinks = new Map([
    ['Recent.md', new Map([['Dashboard.md', []]])],
  ])
  const metadata = {
    getFiles: () => files,
    getFileCache: (path: string) => markdown.get(path) ?? null,
    getBacklinksForFile: (path: string) => ({
      target: path,
      sources: backlinks.get(path) ?? new Map(),
    }),
  } as unknown as MetadataCache
  const parsed = parseBaseConfig(`
views:
  - type: table
    name: Table
    filters:
      and:
        - file.mtime > now() - "3d"
        - file.ext == "md"
    order:
      - file.name
      - file.tags
      - file.backlinks
    sort:
      - property: updated
        direction: DESC
    limit: 10
    summaries:
      file.tags: Unique
`)

  assert.ok(parsed.config)
  const result = queryBase(parsed.config, metadata)
  assert.equal(result.error, null)
  assert.deepEqual(
    result.rows.map((row) => row.file.name),
    ['Recent', 'Yesterday'],
  )
  assert.deepEqual(result.rows[0].file.backlinks, ['Dashboard.md'])
  assert.equal(result.summaries['file.tags'], '2')
  assert.deepEqual(result.view.summaries, { 'file.tags': 'Unique' })
})

function file(path: string, mtime = 1): CachedFile {
  const name = path.slice(path.lastIndexOf('/') + 1)
  return {
    path,
    name,
    stem: name.replace(/\.md$/, ''),
    extension: '.md',
    kind: 'file',
    mtime,
    size: 10,
  }
}

function note(
  path: string,
  frontmatter: Record<string, unknown>,
): CachedMarkdown {
  return {
    path,
    contentHash: 'a'.repeat(64),
    frontmatter,
    aliases: [],
    links: [],
    tags: [],
    lists: [],
  }
}
