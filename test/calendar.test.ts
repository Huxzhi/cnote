import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildMonthDays,
  buildWeekDays,
  collectCalendarDayContent,
  collectCalendarItems,
  collectRemoteCalendarItems,
  collectRemoteReminderItems,
  collectDatedFiles,
  displayFileName,
  isDateOnlyFile,
  parseCalendarStatusResponse,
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

test('calendar status response parses and displays remote events', () => {
  const parsed = parseCalendarStatusResponse({
    code: '0',
    message: 'success',
    data: {
      calList: [{
        title: 'goLab组会',
        start: '2026-07-17T13:00:00+09:00',
        end: '2026-07-17T15:00:00+09:00',
        isAllDay: false,
        calendar: '工作事宜',
      }],
      remList: [{
        due: '2026-07-14T18:00:00+09:00',
        title: '找人做实验，必须抓紧了',
        priority: '无',
      }],
    },
    time: '2026-07-14T15:15:17+09:00',
  })
  assert.equal(parsed.responseTime, '2026-07-14T15:15:17+09:00')
  assert.deepEqual(collectRemoteCalendarItems(parsed.events), [{
    date: '2026-07-17',
    text: '13:00 goLab组会',
    kind: 'external-event',
    details: '工作事宜\n2026-07-17 13:00 — 15:00',
  }])
  assert.deepEqual(collectRemoteReminderItems(parsed.reminders), [{
    date: '2026-07-14',
    text: '18:00 找人做实验，必须抓紧了',
    kind: 'external-reminder',
    details: '提醒事项 · 优先级：无\n2026-07-14 18:00',
  }])
})

test('calendar status response rejects missing calList', () => {
  assert.throws(
    () => parseCalendarStatusResponse({ code: '0', data: {} }),
    /data\.calList/,
  )
})

test('all-day calendar events and midnight reminders omit their time', () => {
  assert.deepEqual(collectRemoteCalendarItems([{
    title: 'Company holiday',
    start: '2026-08-05T00:00:00+09:00',
    end: '2026-08-06T00:00:00+09:00',
    isAllDay: true,
    calendar: 'Work',
  }]), [{
    date: '2026-08-05',
    text: 'Company holiday',
    kind: 'external-event',
    details: 'Work\n2026-08-05 全天',
  }])

  assert.deepEqual(collectRemoteReminderItems([{
    title: 'Read meeting notes',
    due: '2026-08-05T00:00:00+09:00',
    priority: '无',
  }]), [{
    date: '2026-08-05',
    text: 'Read meeting notes',
    kind: 'external-reminder',
    details: '提醒事项 · 优先级：无\n2026-08-05 全天',
  }])
})

test('remote events are available on every covered calendar day', () => {
  const items = collectRemoteCalendarItems([
    {
      title: 'Conference',
      start: '2026-08-05T09:00:00+09:00',
      end: '2026-08-07T00:00:00+09:00',
      isAllDay: false,
      calendar: 'Work',
    },
    {
      title: 'Holiday',
      start: '2026-08-10T00:00:00+09:00',
      end: '2026-08-12T00:00:00+09:00',
      isAllDay: true,
      calendar: 'Personal',
    },
  ])

  assert.deepEqual(
    items.map((item) => [item.date, item.text]),
    [
      ['2026-08-05', '09:00 Conference'],
      ['2026-08-06', '09:00 Conference'],
      ['2026-08-10', 'Holiday'],
      ['2026-08-11', 'Holiday'],
    ],
  )
})

test('day content groups complete reminders, external events, and files', () => {
  const date = '2026-08-05'
  const localDone = {
    date,
    text: 'Finished task',
    kind: 'list-item' as const,
    path: 'Tasks.md',
    line: 4,
    checked: true,
  }
  const localOpen = {
    date,
    text: 'Open task',
    kind: 'list-item' as const,
    path: 'Tasks.md',
    line: 2,
    checked: false,
  }
  const externalReminder = {
    date,
    text: '10:00 External reminder',
    kind: 'external-reminder' as const,
    details: '提醒事项\n2026-08-05 10:00',
  }
  const externalEvent = {
    date,
    text: '13:00 Meeting',
    kind: 'external-event' as const,
    details: 'Work\n2026-08-05 13:00 — 14:00',
  }
  const file = {
    date,
    text: 'Daily.md',
    kind: 'file' as const,
    path: '2026-08-05 Daily.md',
  }

  const content = collectCalendarDayContent([
    localDone,
    externalEvent,
    file,
    externalReminder,
    localOpen,
    { ...localOpen, date: '2026-08-06' },
  ], date)

  assert.deepEqual(content.reminders, [externalReminder, localOpen, localDone])
  assert.deepEqual(content.externalEvents, [externalEvent])
  assert.deepEqual(content.files, [file])
})

test('collectCalendarItems includes list items on their due date', () => {
  assert.deepEqual(
    collectCalendarItems([{
      path: 'Tasks.md',
      frontmatter: {},
      lists: [
        { kind: 'list', visual: 'Ship release', line: 3, checked: false, parent: null, fields: { due: '2026-07-14' } },
        { kind: 'task', visual: 'Finished', line: 5, checked: true, parent: null, fields: { due: '2026-07-14' } },
        { kind: 'task', visual: 'No date', line: 6, checked: false, parent: null, fields: {} },
        { kind: 'bujo', visual: 'Bad date', line: 7, checked: false, parent: null, fields: { due: '2026-02-30' } },
      ],
    }]),
    [
      { path: 'Tasks.md', date: '2026-07-14', text: 'Ship release', line: 3, kind: 'list-item', checked: false, depth: 0 },
      { path: 'Tasks.md', date: '2026-07-14', text: 'Finished', line: 5, kind: 'list-item', checked: true, depth: 0 },
    ],
  )
})

test('calendar hides ordinary lists without due but uses file dates for tasks and BuJo', () => {
  assert.deepEqual(
    collectCalendarItems([{
      path: '2026-07-15 Daily.md',
      frontmatter: {},
      lists: [
        { kind: 'list', visual: 'Hidden ordinary item', line: 2, checked: false, parent: null, fields: {} },
        { kind: 'list', visual: 'Scheduled elsewhere', line: 3, checked: false, parent: null, fields: { due: '2026-07-18' } },
        { kind: 'task', visual: 'Daily task', line: 4, checked: false, parent: null, fields: {} },
        { kind: 'bujo', visual: 'Daily event', line: 5, checked: false, parent: null, fields: {} },
      ],
    }]),
    [
      {
        path: '2026-07-15 Daily.md',
        date: '2026-07-15',
        text: 'Daily.md',
        kind: 'file',
      },
      {
        path: '2026-07-15 Daily.md',
        date: '2026-07-15',
        text: 'Daily task',
        line: 4,
        kind: 'list-item',
        checked: false,
        depth: 0,
      },
      {
        path: '2026-07-15 Daily.md',
        date: '2026-07-15',
        text: 'Daily event',
        line: 5,
        kind: 'list-item',
        checked: false,
        depth: 0,
      },
      {
        path: '2026-07-15 Daily.md',
        date: '2026-07-18',
        text: 'Scheduled elsewhere',
        line: 3,
        kind: 'list-item',
        checked: false,
        depth: 0,
      },
    ],
  )
})

test('buildMonthDays starts weeks on Monday and includes every day in the month', () => {
  const days = buildMonthDays(2026, 6)
  assert.equal(days[0].key, '2026-06-29')
  assert.equal(days.at(-1)?.key, '2026-08-02')
  assert.equal(days.some((day) => day.key === '2026-07-31'), true)
})

test('buildWeekDays returns the Monday-start week containing a date', () => {
  assert.deepEqual(buildWeekDays('2026-07-15').map((day) => day.key), [
    '2026-07-13', '2026-07-14', '2026-07-15', '2026-07-16',
    '2026-07-17', '2026-07-18', '2026-07-19',
  ])
})

test('displayFileName hides a valid date prefix only', () => {
  assert.equal(displayFileName('20260711 daily.md'), 'daily.md')
  assert.equal(displayFileName('2026-07-12-weekly.md'), 'weekly.md')
  assert.equal(displayFileName('20260713.md'), '20260713.md')
  assert.equal(displayFileName('2026-02-30-invalid.md'), '2026-02-30-invalid.md')
})

test('isDateOnlyFile matches an exact dashed date filename only', () => {
  assert.equal(isDateOnlyFile('daily/2026-07-13.md', '2026-07-13'), true)
  assert.equal(isDateOnlyFile('daily/20260713.md', '2026-07-13'), false)
  assert.equal(isDateOnlyFile('daily/2026-07-13 note.md', '2026-07-13'), false)
  assert.equal(isDateOnlyFile('daily/2026-02-30.md', '2026-02-30'), false)
})
