import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EditorState } from '@codemirror/state'
import { editorMarkdownSyntaxExtension } from '../src/lib/cm6/parseMarkdown.ts'
import { collectWebLinks, webLinkHref } from '../src/plugins/core/editor/cm6/webLinkExtension.ts'

test('web links recognize bare, angle and named destinations without trailing punctuation', () => {
  const doc = 'https://example.com/a?q=1#part。\nwww.example.com,\n<http://example.org>\n[Example](https://example.net/path "Title")'
  const state = EditorState.create({ doc, extensions: [editorMarkdownSyntaxExtension] })
  assert.deepEqual(collectWebLinks(state).map(link => link.href), [
    'https://example.com/a?q=1#part', 'https://www.example.com/', 'http://example.org/', 'https://example.net/path',
  ])
})

test('web navigation excludes code, images, internal links and unsafe protocols', () => {
  const doc = '---\nurl: https://frontmatter.example\n---\n`https://inline.example`\n\n```\nhttps://code.example\n```\n\n![Image](https://image.example/a.png)\n[[https://wiki.example]]\n[Internal](note.md)\n[Unsafe](javascript:alert)\nhttps://safe.example'
  const state = EditorState.create({ doc, extensions: [editorMarkdownSyntaxExtension] })
  assert.deepEqual(collectWebLinks(state).map(link => link.href), ['https://safe.example/'])
  for (const value of ['javascript:alert(1)', 'data:text/html,hello', 'file:///tmp/note', '//example.com', 'mailto:a@b.com', 'https://'])
    assert.equal(webLinkHref(value), null)
})

test('web links follow edits and keep balanced parentheses in URLs', () => {
  let state = EditorState.create({ doc: 'https://example.com/wiki/Test_(one).', extensions: [editorMarkdownSyntaxExtension] })
  assert.equal(collectWebLinks(state)[0]?.href, 'https://example.com/wiki/Test_(one)')
  state = state.update({ changes: { from: 0, to: state.doc.length, insert: 'plain text' } }).state
  assert.deepEqual(collectWebLinks(state), [])
})
