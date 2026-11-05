import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createWikiLinkFormatter, resolveRelativeWikiTarget } from '../src/metadata/wikiLinkPath.ts'

test('format paths with explicit relative bases and root-path fallback for name collisions', () => {
  const format = createWikiLinkFormatter(['notes/A.md', 'other/A.md', 'notes/Unique.md', 'notes/v1.2.md', 'assets/image.png'])
  assert.equal(format('notes/A.md', 'Ref.md', 'short'), 'notes/A')
  assert.equal(format('notes/Unique.md', 'Ref.md', 'short'), 'Unique')
  assert.equal(format('notes/Unique.md', 'Ref.md', 'absolute'), 'notes/Unique')
  assert.equal(format('notes/Unique.md', 'notes/Ref.md', 'relative'), './Unique')
  assert.equal(format('notes/Unique.md', 'a/b/Ref.md', 'relative'), '../../notes/Unique')
  assert.equal(format('notes/Unique.md', 'Ref.md', 'short', true), 'Unique.md')
  assert.equal(format('notes/v1.2.md', 'Ref.md', 'absolute'), 'notes/v1.2.md')
  assert.equal(format('assets/image.png', 'Ref.md', 'short'), 'image.png')
})

test('relative targets require source and cannot escape vault root', () => {
  assert.equal(resolveRelativeWikiTarget('../notes/A', 'refs/Ref.md'), 'notes/A')
  assert.equal(resolveRelativeWikiTarget('./A', 'refs/Ref.md'), 'refs/A')
  assert.equal(resolveRelativeWikiTarget('../../A', 'refs/Ref.md'), null)
  assert.equal(resolveRelativeWikiTarget('./A'), null)
})
