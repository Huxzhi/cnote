import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nestedTagParts } from '../src/plugins/core/editor/cm6/inlineTagDecorations.ts'
import { collectTaggedFiles } from '../src/plugins/core/editor/tagFilesModal.ts'

test('nested tag parts map each visible segment to its prefix tag', () => {
  assert.deepEqual(
    nestedTagParts({
      tag: 'project/work/ui',
      from: 10,
      to: 26,
    }),
    [
      { from: 10, to: 18, tag: 'project' },
      { from: 18, to: 23, tag: 'project/work' },
      { from: 23, to: 26, tag: 'project/work/ui' },
    ],
  )
})

test('tag results include descendants and show every tag on each file', () => {
  const files = [
    {
      path: 'A.md',
      tags: ['project/work', 'topic'],
      frontmatter: { tags: ['status/active'] },
    },
    {
      path: 'folder/B.md',
      tags: ['project/home'],
      frontmatter: { tags: '#important, owner/me' },
    },
    {
      path: 'C.md',
      tags: ['unrelated'],
      frontmatter: {},
    },
  ]

  assert.deepEqual(collectTaggedFiles(files, 'project'), [
    {
      path: 'A.md',
      tags: ['project/work', 'status/active', 'topic'],
    },
    {
      path: 'folder/B.md',
      tags: ['important', 'owner/me', 'project/home'],
    },
  ])
  assert.deepEqual(collectTaggedFiles(files, '#project/work'), [
    {
      path: 'A.md',
      tags: ['project/work', 'status/active', 'topic'],
    },
  ])
})
