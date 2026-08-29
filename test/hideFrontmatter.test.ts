import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EditorState } from '@codemirror/state'
import { hideFrontmatterExtension } from '../src/plugins/core/editor/cm6/hideFrontmatterExtension.ts'

test('read-only Markdown preview hides the complete frontmatter block', () => {
  const source = '---\ntags: [work]\nstatus: active\n---\n# Heading'
  const state = EditorState.create({
    doc: source,
    extensions: [hideFrontmatterExtension],
  })
  const ranges: Array<{ from: number; to: number }> = []
  state.field(hideFrontmatterExtension).between(
    0,
    state.doc.length,
    (from, to) => ranges.push({ from, to }),
  )

  assert.deepEqual(ranges, [{ from: 0, to: source.indexOf('#') }])
})

test('read-only Markdown preview keeps documents without frontmatter', () => {
  const state = EditorState.create({
    doc: '# Heading\n\nBody',
    extensions: [hideFrontmatterExtension],
  })
  let ranges = 0
  state.field(hideFrontmatterExtension).between(
    0,
    state.doc.length,
    () => ranges++,
  )

  assert.equal(ranges, 0)
})
