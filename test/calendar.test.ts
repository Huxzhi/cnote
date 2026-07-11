import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildMonthDays,
  collectDatedFiles,
  displayFileName,
} from '../src/plugins/calendar/calendar.ts'

test('collectDatedFiles accepts valid dated frontmatter values only', () => {
  const files = collectDatedFiles([
    { path: 'b.md', frontmatter: { dated: '2026-07-10' } },
    { path: 'a.md', frontmatter: { dated: '2026-07-10' } },
    { path: '20260711 daily.md', frontmatter: {} },
    { path: '2026-07-12-weekly.md', frontmatter: {} },
    { path: '20260713.md', frontmatter: { dated: 'bad' } },
    { path: 'invalid.md', frontmatter: { dated: '2026-02-30' } },
    { path: 'missing.md', frontmatter: {} },
  ])
  assert.deepEqual(files, [
    { path: '2026-07-12-weekly.md', date: '2026-07-12' },
    { path: '20260711 daily.md', date: '2026-07-11' },
    { path: '20260713.md', date: '2026-07-13' },
    { path: 'a.md', date: '2026-07-10' },
    { path: 'b.md', date: '2026-07-10' },
  ])
})

test('buildMonthDays starts weeks on Monday and includes every day in the month', () => {
  const days = buildMonthDays(2026, 6)
  assert.equal(days[0].key, '2026-06-29')
  assert.equal(days.at(-1)?.key, '2026-08-02')
  assert.equal(days.some((day) => day.key === '2026-07-31'), true)
})

test('displayFileName hides a valid date prefix only', () => {
  assert.equal(displayFileName('20260711 daily.md'), 'daily.md')
  assert.equal(displayFileName('2026-07-12-weekly.md'), 'weekly.md')
  assert.equal(displayFileName('20260713.md'), '20260713.md')
  assert.equal(displayFileName('2026-02-30-invalid.md'), '2026-02-30-invalid.md')
})
