import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EditorState } from '@codemirror/state'
import { pastedWebUrl, titledMarkdownLink, canTitlePastedLink } from '../src/plugins/core/editor/cm6/pasteLinkTitle.ts'

test('only single HTTP URLs without credentials are candidates', () => {
  assert.equal(pastedWebUrl('https://example.com/a?q=1#part'), 'https://example.com/a?q=1#part')
  for (const value of ['hello https://example.com', 'https://example.com\nhttps://other.com', 'javascript:alert(1)', 'ftp://example.com', 'https://user:pass@example.com', '[title](https://example.com)']) {
    assert.equal(pastedWebUrl(value), null)
  }
})

test('page titles are escaped as literal labels and URL parentheses remain safe', () => {
  assert.equal(titledMarkdownLink('A [B] *C*\n D', 'https://example.com/a(b)'), '[A \\[B\\] \\*C\\* D](<https://example.com/a(b)>)')
})

test('frontmatter and substrings of a larger URL are excluded', () => {
  const frontmatter = EditorState.create({ doc: '---\nurl: https://example.com\n---\n' })
  assert.equal(canTitlePastedLink(frontmatter, 9, 28), false)
  const state = EditorState.create({ doc: 'xhttps://example.com' })
  assert.equal(canTitlePastedLink(state, 1, state.doc.length), false)
})
