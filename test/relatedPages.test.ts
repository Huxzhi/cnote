import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FileManager } from '../src/fileManager.ts'
import {
  collectBacklinkPages,
  collectForwardLinkPages,
  collectSameTagColumns,
  readMarkdownRelatedOptions,
  withMarkdownRelatedOption,
} from '../src/plugins/core/editor/relatedPages.ts'
import { Workspace } from '../src/workspace/workspace.ts'

class MemoryStorage {
  values = new Map<string, string>()
  getItem(key: string) {
    return this.values.get(key) ?? null
  }
  setItem(key: string, value: string) {
    this.values.set(key, value)
  }
}

const defaults = {
  showBacklinksAtBottom: true,
  showSameTagFilesAtBottom: false,
}

test('Markdown related options use defaults and preserve leaf overrides', () => {
  assert.deepEqual(readMarkdownRelatedOptions({ path: 'a.md' }, defaults), defaults)
  assert.deepEqual(
    readMarkdownRelatedOptions(
      { path: 'a.md', showBacklinksAtBottom: false },
      defaults,
    ),
    {
      showBacklinksAtBottom: false,
      showSameTagFilesAtBottom: false,
    },
  )
  assert.deepEqual(
    withMarkdownRelatedOption(
      { path: 'a.md', showBacklinksAtBottom: false },
      'showSameTagFilesAtBottom',
      true,
    ),
    {
      path: 'a.md',
      showBacklinksAtBottom: false,
      showSameTagFilesAtBottom: true,
    },
  )
})

test('backlinks are sorted and retain the reference count', () => {
  assert.deepEqual(
    collectBacklinkPages(
      new Map([
        ['z.md', [{}, {}]],
        ['a.md', [{}]],
      ]),
    ),
    [
      { path: 'a.md', count: 1 },
      { path: 'z.md', count: 2 },
    ],
  )
})

test('forward links are sorted and retain the reference count', () => {
  assert.deepEqual(
    collectForwardLinkPages(
      new Map([
        ['z.md', 2],
        ['a.md', 1],
      ]),
    ),
    [
      { path: 'a.md', count: 1 },
      { path: 'z.md', count: 2 },
    ],
  )
})

test('same-tag pages match exact tags from inline and frontmatter metadata', () => {
  const files = [
    {
      path: 'current.md',
      tags: ['project/work', 'topic'],
      frontmatter: { tags: ['status/active'] },
    },
    {
      path: 'inline.md',
      tags: ['topic', 'project/home'],
      frontmatter: { cover: 'https://example.com/inline.png' },
    },
    {
      path: 'frontmatter.md',
      tags: [],
      frontmatter: { tags: '#status/active, owner/me' },
    },
    {
      path: 'parent-only.md',
      tags: ['project'],
      frontmatter: {},
    },
  ]

  assert.deepEqual(collectSameTagColumns(files, 'current.md'), [
    {
      tag: 'status/active',
      files: [{ path: 'frontmatter.md', thumbnail: null }],
    },
    {
      tag: 'topic',
      files: [
        {
          path: 'inline.md',
          thumbnail: 'https://example.com/inline.png',
        },
      ],
    },
  ])
})

test('opening another Markdown file preserves per-leaf related options', () => {
  const workspace = new Workspace(new MemoryStorage())
  const files = new FileManager(workspace)
  const leaf = files.openFile('first.md')
  leaf.setViewData({
    path: 'first.md',
    showBacklinksAtBottom: false,
    showSameTagFilesAtBottom: true,
  })

  files.openFile('second.md')

  assert.deepEqual(workspace.activeLeaf?.getViewData(), {
    path: 'second.md',
    showBacklinksAtBottom: false,
    showSameTagFilesAtBottom: true,
  })
})
