import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EditorState } from '@codemirror/state'
import { markdown } from '@codemirror/lang-markdown'
import { markdownPlainText } from '../src/plugins/core/editor/cm6/plainText.ts'
import { continueJournalPrefix } from '../src/plugins/core/editor/cm6/markdownShortcuts.ts'

test('plain copy removes Markdown syntax but preserves text, newlines and code punctuation', () => {
  assert.equal(markdownPlainText('---\ncreated: today\n---\n\n- = 内容'), '内容')
  assert.equal(markdownPlainText('- - 事件\n- = 心情\n- ~ 想法\n- ! 重要\n- & 关注'), '事件\n心情\n想法\n重要\n关注')
  assert.equal(markdownPlainText('```\n- = 原样保留\n```'), '\n- = 原样保留\n')
  assert.equal(markdownPlainText('# Title\n\n- **bold** and *italic*\n> ~~old~~ ==new=='), 'Title\n\nbold and italic\nold new')
  assert.equal(markdownPlainText('[label](https://example.com) [[Note|Alias]] ![picture](image.png)'), 'label Alias picture')
  assert.equal(markdownPlainText('- [x] done\n- [>] later\n- [-] cancelled'), 'done\nlater\ncancelled')
  assert.equal(markdownPlainText('`a ** b == c`\n```js\nconst x = "**keep**"\n```'), 'a ** b == c\n\nconst x = "**keep**"\n')
  assert.equal(markdownPlainText('2 + 3 = 5\nhttps://example.com\n中文🙂'), '2 + 3 = 5\nhttps://example.com\n中文🙂')
})

function enter(doc: string, anchor = doc.length) {
  let state = EditorState.create({ doc, selection: { anchor }, extensions: [markdown()] })
  const handled = continueJournalPrefix({
    get state() { return state },
    dispatch(transaction) { state = transaction.state },
  } as never)
  return { handled, text: state.doc.toString() }
}

test('Enter continues journal prefixes, preserves indentation and exits empty lines', () => {
  for (const prefix of ['- - ', '- = ', '- ~ ', '  - = ', '- - ~ ']) {
    assert.deepEqual(enter(`${prefix}内容`), { handled: true, text: `${prefix}内容\n${prefix}` })
    assert.deepEqual(enter(prefix), { handled: true, text: '' })
  }
  assert.deepEqual(enter('- = abcd', 6), { handled: true, text: '- = ab\n- = cd' })
  assert.equal(enter('- normal').handled, false)
  assert.equal(enter('```\n- = code\n```', 12).handled, false)
})
