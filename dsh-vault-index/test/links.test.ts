import assert from 'node:assert/strict'
import test from 'node:test'
import type { StoredLink, VaultMetadata } from '../src/api.ts'
import { LinkIndex } from '../src/links.ts'
import type { VaultFileRecord } from '../src/parser/types.ts'

function link(targetRaw: string, kind: StoredLink['kind'] = 'wiki'): StoredLink {
  return {
    kind,
    targetRaw,
    anchor: null,
    label: null,
    line: 1,
    column: 1,
    external: /^(?:https?|mailto|file|javascript):/i.test(targetRaw),
  }
}

function record(
  path: string,
  options: {
    aliases?: string[]
    tags?: string[]
    links?: StoredLink[]
  } = {},
): VaultFileRecord {
  const metadata: VaultMetadata = {
    title: path,
    aliases: options.aliases ?? [],
    tags: options.tags ?? [],
    frontmatter: {},
    headings: [],
    attachment: null,
  }
  return {
    path,
    kind: 'note',
    size: 1,
    sourceVersion: 'v1',
    contentHash: 'a'.repeat(64),
    parserVersion: 1,
    indexedAt: 1,
    metadata,
    links: options.links ?? [],
    parseError: null,
  }
}

test('resolves exact paths, stems, filenames, aliases and anchors', () => {
  const index = new LinkIndex([
    record('folder/Note.md'),
    record('Unique.md'),
    record('images/pic.png'),
    record('AliasTarget.md', { aliases: ['Readable Name'] }),
  ])

  assert.deepEqual(index.resolve('folder/Note.md'), {
    kind: 'resolved',
    path: 'folder/Note.md',
    via: 'exact',
    anchor: null,
  })
  assert.deepEqual(index.resolve('Unique'), {
    kind: 'resolved',
    path: 'Unique.md',
    via: 'exact',
    anchor: null,
  })
  assert.deepEqual(index.resolve('Unique.md'), {
    kind: 'resolved',
    path: 'Unique.md',
    via: 'exact',
    anchor: null,
  })
  assert.deepEqual(index.resolve('pic.png'), {
    kind: 'resolved',
    path: 'images/pic.png',
    via: 'stem',
    anchor: null,
  })
  assert.deepEqual(index.resolve('Readable Name'), {
    kind: 'resolved',
    path: 'AliasTarget.md',
    via: 'alias',
    anchor: null,
  })
  assert.deepEqual(index.resolve('Unique#Heading'), {
    kind: 'resolved',
    path: 'Unique.md',
    via: 'exact',
    anchor: 'Heading',
  })
  assert.deepEqual(index.resolve('#Local', 'folder/Note.md'), {
    kind: 'resolved',
    path: 'folder/Note.md',
    via: 'exact',
    anchor: 'Local',
  })
})

test('resolves relative Markdown links without global fallback', () => {
  const index = new LinkIndex([
    record('notes/Source.md'),
    record('notes/Target.md'),
    record('Other/Target.md'),
  ])

  assert.deepEqual(index.resolve('../Other/Target.md', 'notes/Source.md'), {
    kind: 'resolved',
    path: 'Other/Target.md',
    via: 'relative',
    anchor: null,
  })
  assert.deepEqual(index.resolve('Target', 'notes/Source.md'), {
    kind: 'resolved',
    path: 'notes/Target.md',
    via: 'relative',
    anchor: null,
  })
})

test('reports ambiguity instead of choosing a candidate', () => {
  const index = new LinkIndex([
    record('a/Alpha.md'),
    record('b/Alpha.md'),
  ])
  assert.deepEqual(index.resolve('Alpha'), {
    kind: 'ambiguous',
    candidates: [
      { path: 'a/Alpha.md', via: 'stem' },
      { path: 'b/Alpha.md', via: 'stem' },
    ],
  })
})

test('markdown links do not fall back to stems or aliases', () => {
  const index = new LinkIndex([
    record('a/Alpha.md', { aliases: ['Alias'] }),
    record('b/Source.md', { links: [link('Alpha', 'markdown')] }),
  ])
  assert.equal(index.getOutgoing('b/Source.md')[0]?.targetPath, null)
  assert.deepEqual(index.resolve('https://example.com', 'a/Source.md'), {
    kind: 'missing',
  })
})

test('builds outgoing links and backlinks from resolved links', () => {
  const index = new LinkIndex([
    record('Source.md', {
      links: [link('Target'), link('https://example.com/x')],
    }),
    record('Target.md'),
  ])

  const outgoing = index.getOutgoing('Source.md')
  assert.equal(outgoing.length, 2)
  assert.equal(outgoing[0]?.targetPath, 'Target.md')
  assert.equal(outgoing[1]?.targetPath, null)
  assert.equal(outgoing[1]?.external, true)
  assert.equal(index.unresolvedLinkCount, 0)

  const backlinks = index.getBacklinks('Target.md')
  assert.equal(backlinks.length, 1)
  assert.equal(backlinks[0]?.source, 'Source.md')
  assert.equal(backlinks[0]?.links[0]?.line, 1)
})

test('re-resolves sources when a new alias makes a missing link valid', () => {
  const index = new LinkIndex([
    record('Source.md', { links: [link('New Alias')] }),
    record('Target.md'),
  ])
  assert.equal(index.getOutgoing('Source.md')[0]?.targetPath, null)

  const target = record('Target.md', { aliases: ['New Alias'] })
  const changes = index.applyChanges([target], [])
  assert.deepEqual(changes.sources, ['Source.md'])
  assert.deepEqual(changes.targets, ['Target.md'])
  assert.equal(index.getOutgoing('Source.md')[0]?.targetPath, 'Target.md')
  assert.equal(index.getBacklinks('Target.md')[0]?.source, 'Source.md')
})

test('re-resolves a stem link when a second candidate appears', () => {
  const index = new LinkIndex([
    record('Source.md', { links: [link('Alpha')] }),
    record('a/Alpha.md'),
  ])
  assert.equal(index.getOutgoing('Source.md')[0]?.targetPath, 'a/Alpha.md')

  const changes = index.applyChanges([record('b/Alpha.md')], [])
  assert.deepEqual(changes.sources, ['Source.md'])
  assert.deepEqual(changes.targets, ['a/Alpha.md'])
  assert.equal(index.getOutgoing('Source.md')[0]?.targetPath, null)
  assert.equal(index.getBacklinks('a/Alpha.md').length, 0)
})

test('clears backlinks when a target is removed', () => {
  const index = new LinkIndex([
    record('Source.md', { links: [link('Target')] }),
    record('Target.md'),
  ])
  const changes = index.applyChanges([], ['Target.md'])
  assert.deepEqual(changes.targets, ['Target.md'])
  assert.equal(index.getBacklinks('Target.md').length, 0)
  assert.equal(index.getOutgoing('Source.md')[0]?.targetPath, null)
  assert.equal(index.unresolvedLinkCount, 1)
})

test('collects unique tags case-insensitively', () => {
  const index = new LinkIndex([
    record('A.md', { tags: ['beta', 'Alpha'] }),
    record('B.md', { tags: ['alpha'] }),
  ])
  assert.deepEqual(index.getTags(), ['Alpha', 'beta'])
})

test('escapes traversal in relative link targets', () => {
  const index = new LinkIndex([record('Note.md')])
  assert.deepEqual(index.resolve('../../etc/passwd', 'Note.md'), {
    kind: 'missing',
  })
})
