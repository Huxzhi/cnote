import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCalloutHeader, wrapCallout } from '../src/lib/cm6/callout.ts'
test('callout headers preserve titles and fold defaults and normalize type names', () => {
  assert.deepEqual(parseCalloutHeader('> [!WARNING]- **Careful**'), { type: 'warning', fold: '-', title: '**Careful**' })
  assert.deepEqual(parseCalloutHeader('> [!tip]+'), { type: 'tip', fold: '+', title: 'Tip' })
  assert.equal(parseCalloutHeader('> ordinary quote'), null)
  assert.equal(parseCalloutHeader('text [!note]'), null)
  assert.equal(wrapCallout('first\n\nsecond'), '> [!note]\n> first\n> \n> second')
})
