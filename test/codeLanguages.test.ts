import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  codeLanguages,
  matchCodeLanguage,
} from '../src/lib/cm6/codeLanguages.ts'

test('common fenced code languages and aliases are recognized', () => {
  const cases = {
    javascript: 'JavaScript',
    js: 'JavaScript',
    typescript: 'TypeScript',
    ts: 'TypeScript',
    json: 'JSON',
    css: 'CSS',
    html: 'HTML',
    sql: 'SQL',
    python: 'Python',
    bash: 'Shell',
    sh: 'Shell',
  }
  for (const [info, expected] of Object.entries(cases)) {
    assert.equal(matchCodeLanguage(info)?.name, expected)
  }
})

test('other catalog languages stay available and unknown languages fall back', () => {
  assert.equal(matchCodeLanguage('rust')?.name, 'Rust')
  assert.equal(matchCodeLanguage('go title=example')?.name, 'Go')
  assert.equal(matchCodeLanguage('definitely-not-a-language'), null)
  assert.ok(codeLanguages.length > 8)
})
