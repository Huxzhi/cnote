import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  markdownTitle,
  normalizeMarkdownTitle,
} from '../src/plugins/core/editor/MarkdownFileTitle.ts'

test('Markdown file titles omit one optional .md suffix', () => {
  assert.equal(markdownTitle('notes/hello.md'), 'hello')
  assert.equal(markdownTitle('notes/hello.MD'), 'hello')
  assert.equal(markdownTitle('notes/hello.md.md'), 'hello.md')
  assert.equal(normalizeMarkdownTitle('  renamed  '), 'renamed')
  assert.equal(normalizeMarkdownTitle('renamed.md'), 'renamed')
})
