import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  isRecallMode,
  withRecallMode,
} from '../src/plugins/core/recall/recallExtension.ts'
import { parseRecallItems } from '../src/plugins/core/recall/recallSyntax.ts'

test('Recall parses concept cards and inline highlight clozes', () => {
  const source = [
    '---',
    'ignored :: metadata',
    '---',
    '',
    'Concept :: Definition',
    'Remember ==this answer== today.',
    '`inline ==code==`',
    '```md',
    'hidden :: card',
    '==hidden==',
    '```',
  ].join('\n')

  const items = parseRecallItems(source)
  const definition = source.indexOf('Definition')
  const cloze = source.indexOf('==this answer==')
  assert.deepEqual(items, [
    {
      kind: 'concept',
      from: definition,
      to: definition + 'Definition'.length,
      markerFrom: source.indexOf('::', source.indexOf('Concept')),
      markerTo: source.indexOf('::', source.indexOf('Concept')) + 2,
    },
    {
      kind: 'cloze',
      from: cloze,
      to: cloze + '==this answer=='.length,
      contentFrom: cloze + 2,
      contentTo: cloze + '==this answer'.length,
    },
  ])
})

test('Recall avoids overlapping a cloze inside a concept answer', () => {
  const source = 'Question :: ==Answer=='
  const answer = source.indexOf('==Answer==')
  assert.deepEqual(parseRecallItems(source), [
    {
      kind: 'concept',
      from: answer,
      to: source.length,
      markerFrom: source.indexOf('::'),
      markerTo: source.indexOf('::') + 2,
    },
  ])
})

test('Recall mode is a Markdown-specific state property', () => {
  const enabled = withRecallMode(
    { path: 'Note.md', mode: 'edit', embedded: false },
    true,
  )
  assert.equal(isRecallMode(enabled), true)
  assert.equal(enabled.mode, 'view')
  assert.deepEqual(withRecallMode(enabled, false), {
    path: 'Note.md',
    mode: 'view',
    embedded: false,
  })
})
