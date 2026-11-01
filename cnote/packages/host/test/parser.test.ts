import assert from 'node:assert/strict'
import test from 'node:test'
import { parseMarkdown, splitFrontmatter } from '../src/parser/markdown.ts'

test('parses frontmatter, aliases, tags and title precedence', () => {
  const note = parseMarkdown(
    [
      '---',
      'title: Frontmatter title',
      'aliases: [One, Two]',
      'tags:',
      '  - alpha',
      '  - Beta',
      '---',
      '',
      '# Heading title',
      '',
      'Body #inline-tag',
    ].join('\n'),
    'folder/Note.md',
  )

  assert.equal(note.title, 'Frontmatter title')
  assert.deepEqual(note.aliases, ['One', 'Two'])
  assert.deepEqual(note.tags, ['alpha', 'Beta', 'inline-tag'])
  assert.equal(note.frontmatter.title, 'Frontmatter title')
  assert.equal(note.parseError, null)
  assert.deepEqual(
    note.headings.map((heading) => [heading.level, heading.text]),
    [[1, 'Heading title']],
  )
})

test('falls back to the first H1 and then the filename stem', () => {
  const withHeading = parseMarkdown('# First H1\n\n# Second H1', 'a/Stem.md')
  assert.equal(withHeading.title, 'First H1')
  const withoutHeading = parseMarkdown('no headings', 'a/Stem.md')
  assert.equal(withoutHeading.title, 'Stem')
})

test('collects wiki links, embeds, anchors and aliases', () => {
  const note = parseMarkdown(
    [
      '[[Target]] [[Folder/Other#Section|label]]',
      '![[image.png]] ![[Doc|300]]',
    ].join('\n'),
    'Note.md',
  )

  assert.equal(note.links.length, 4)
  const wiki = note.links[0]
  assert.ok(wiki)
  assert.equal(wiki.kind, 'wiki')
  assert.equal(wiki.targetRaw, 'Target')
  assert.equal(wiki.anchor, null)
  assert.equal(wiki.line, 1)
  assert.equal(wiki.column, 1)
  assert.equal(wiki.external, false)

  const anchored = note.links[1]
  assert.ok(anchored)
  assert.equal(anchored.targetRaw, 'Folder/Other')
  assert.equal(anchored.anchor, 'Section')
  assert.equal(anchored.label, 'label')

  const embed = note.links[2]
  assert.ok(embed)
  assert.equal(embed.kind, 'embed')
  assert.equal(embed.targetRaw, 'image.png')
  assert.equal(note.links[3]?.label, '300')
})

test('collects Markdown links, reference links and autolinks', () => {
  const note = parseMarkdown(
    [
      '[relative](folder/Page.md#anchor "title")',
      '[Reference][ref] and [short]',
      '<https://example.com/x>',
      '',
      '[ref]: ./target.md',
      '[short]: other.md',
    ].join('\n'),
    'folder/Source.md',
  )

  const targets = note.links.map((link) => [
    link.kind,
    link.targetRaw,
    link.anchor,
    link.external,
  ])
  assert.deepEqual(targets, [
    ['markdown', 'folder/Page.md', 'anchor', false],
    ['markdown', './target.md', null, false],
    ['markdown', 'other.md', null, false],
    ['markdown', 'https://example.com/x', null, true],
  ])
})

test('ignores tags and wiki syntax inside code', () => {
  const note = parseMarkdown(
    [
      '`#inline-code` and `[[NoLink]]`',
      '',
      '```md',
      '#fenced [[NoFencedLink]]',
      '```',
      '',
      'real #tag',
    ].join('\n'),
    'Note.md',
  )
  assert.deepEqual(note.tags, ['tag'])
  assert.equal(note.links.length, 0)
})

test('does not treat URL fragments as tags', () => {
  const note = parseMarkdown(
    'https://example.com/page#fragment and #real',
    'Note.md',
  )
  assert.deepEqual(note.tags, ['real'])
})

test('keeps body lines accurate after frontmatter', () => {
  const note = parseMarkdown(
    ['---', 'title: T', '---', '', 'line five [[Link]]'].join('\n'),
    'Note.md',
  )
  assert.equal(note.links[0]?.line, 5)
})

test('YAML failures fail soft and keep parsing the body', () => {
  const note = parseMarkdown(
    ['---', 'tags: [unclosed', '---', '', '# Body', '[[Link]]'].join('\n'),
    'Note.md',
  )
  assert.ok(note.parseError)
  assert.equal(note.parseError?.code, 'VAULT_PARSE_FAILED')
  assert.equal(note.title, 'Body')
  assert.equal(note.links.length, 1)
})

test('splits frontmatter with CRLF and closing dots', () => {
  const split = splitFrontmatter('---\r\ntitle: T\r\n...\r\nBody')
  assert.equal(split.yaml, 'title: T')
  assert.equal(split.body, 'Body')
  assert.equal(split.lineOffset, 3)
})

test('normalizes JSON-unsafe frontmatter values', () => {
  const note = parseMarkdown(
    [
      '---',
      'date: 2024-01-02',
      'big: 123456789012345678901234567890',
      'nested:',
      '  a: [1, true, null]',
      '---',
    ].join('\n'),
    'Note.md',
  )
  assert.equal(note.frontmatter.date, '2024-01-02')
  assert.equal(typeof note.frontmatter.big, 'string')
  assert.deepEqual(note.frontmatter.nested, { a: [1, true, null] })
})
