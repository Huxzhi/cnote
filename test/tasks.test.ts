import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  cloneTaskPluginData,
  DEFAULT_TASK_PLUGIN_DATA,
  parseTaskPluginData,
} from '../src/plugins/tasks/taskData.ts'
import {
  collectTasks,
  filterTasks,
  paginateTasks,
  type TaskFilter,
  type TaskRecord,
} from '../src/plugins/tasks/taskQuery.ts'
import type { ListItem } from '../src/metadata/types.ts'

function item(
  kind: ListItem['kind'],
  line: number,
  visual: string,
  options: Partial<ListItem> = {},
): ListItem {
  return {
    kind,
    text: visual,
    visual,
    line,
    lineCount: 1,
    heading: null,
    parent: null,
    children: [],
    symbol: '-',
    signifier: kind === 'task' ? ' ' : null,
    status: kind === 'task' ? ' ' : null,
    checked: false,
    fields: {},
    tags: [],
    ...options,
  }
}

const tasks = collectTasks([
  {
    path: 'Projects/Launch.md',
    lists: [
      item('task', 8, 'Ship beta', {
        fields: { due: '2026-09-02', area: 'Product' },
        tags: ['release/mobile'],
        heading: 'Release',
      }),
      item('list', 12, 'ordinary list item'),
    ],
  },
  {
    path: 'Daily/2026-09-01.md',
    lists: [
      item('task', 3, 'Send report', {
        checked: true,
        status: 'x',
        fields: { due: '2026-09-01', area: 'Office' },
        tags: ['work'],
      }),
      item('bujo', 6, 'Meeting note'),
    ],
  },
])

function filter(overrides: Partial<TaskFilter> = {}): TaskFilter {
  return {
    completion: 'all',
    query: '',
    path: '',
    tags: [],
    properties: [],
    sort: 'path',
    ...overrides,
  }
}

test('task aggregation includes only metadata task list items', () => {
  assert.deepEqual(
    tasks.map((task) => [task.path, task.line, task.text, task.checked]),
    [
      ['Projects/Launch.md', 8, 'Ship beta', false],
      ['Daily/2026-09-01.md', 3, 'Send report', true],
    ],
  )
})

test('task aggregation excludes entries containing only numbers and punctuation', () => {
  const collected = collectTasks([{
    path: 'Daily/2026-09-03.md',
    lists: [
      item('task', 1, '1、'),
      item('task', 2, '2、，'),
      item('task', 3, '1.'),
      item('task', 4, '3、完成材料'),
      item('task', 5, '4. Review notes'),
    ],
  }])

  assert.deepEqual(
    collected.map((task) => task.text),
    ['3、完成材料', '4. Review notes'],
  )
})

test('task aggregation derives a missing due date from the Markdown file date', () => {
  const derived = collectTasks([
    {
      path: 'Daily/20260903 note.md',
      frontmatter: {},
      lists: [
        item('task', 2, 'Uses filename date'),
        item('task', 3, 'Keeps explicit due', {
          fields: { due: '2026-09-10' },
        }),
      ],
    },
    {
      path: 'Journal.md',
      frontmatter: { dated: '2026-09-04' },
      lists: [
        item('task', 1, 'Uses frontmatter date', {
          fields: { Due: '' },
        }),
      ],
    },
    {
      path: '2026-02-30 invalid.md',
      frontmatter: {},
      lists: [item('task', 1, 'Invalid file date')],
    },
  ])

  assert.deepEqual(
    derived.map((task) => [task.text, task.fields]),
    [
      ['Uses filename date', { due: '2026-09-03' }],
      ['Keeps explicit due', { due: '2026-09-10' }],
      ['Uses frontmatter date', { Due: '2026-09-04' }],
      ['Invalid file date', {}],
    ],
  )
})

test('task pagination clamps pages and returns stable one-based ranges', () => {
  const items = Array.from({ length: 112 }, (_, index) => index + 1)
  assert.deepEqual(paginateTasks(items, 2, 50), {
    items: items.slice(50, 100),
    page: 2,
    pageCount: 3,
    first: 51,
    last: 100,
  })
  assert.deepEqual(paginateTasks(items, 99, 50), {
    items: items.slice(100),
    page: 3,
    pageCount: 3,
    first: 101,
    last: 112,
  })
  assert.deepEqual(paginateTasks([], 4, 50), {
    items: [],
    page: 1,
    pageCount: 0,
    first: 0,
    last: 0,
  })
})

test('task filters combine status, path, descendant tags, and properties', () => {
  assert.deepEqual(
    filterTasks(tasks, filter({
      completion: 'open',
      path: 'projects/',
      tags: ['release'],
      properties: [
        { key: 'AREA', value: 'duct' },
        { key: 'due', value: '' },
      ],
    })).map((task) => task.text),
    ['Ship beta'],
  )
  assert.deepEqual(
    filterTasks(tasks, filter({ completion: 'completed', query: 'office' }))
      .map((task) => task.text),
    ['Send report'],
  )
})

test('due sorting places dated tasks first and uses path as a stable fallback', () => {
  const additional: TaskRecord[] = [
    {
      id: 'undated',
      path: 'A.md',
      line: 0,
      text: 'No due date',
      checked: false,
      status: ' ',
      heading: null,
      tags: [],
      fields: {},
    },
    {
      id: 'invalid',
      path: 'Z.md',
      line: 0,
      text: 'Invalid due date',
      checked: false,
      status: ' ',
      heading: null,
      tags: [],
      fields: { due: '2026-02-30' },
    },
  ]
  assert.deepEqual(
    filterTasks([...tasks, ...additional], filter({ sort: 'due' }))
      .map((task) => task.text),
    ['Send report', 'Ship beta', 'No due date', 'Invalid due date'],
  )
})

test('completion sorting uses completion dates and places missing dates last', () => {
  const datedTasks: TaskRecord[] = [
    {
      ...tasks[0],
      id: 'completed-later',
      text: 'Completed later',
      fields: { ...tasks[0].fields, completion: '2026-09-03' },
    },
    {
      ...tasks[1],
      id: 'completed-earlier',
      text: 'Completed earlier',
      fields: { ...tasks[1].fields, completion: '2026-09-01' },
    },
    {
      ...tasks[0],
      id: 'completion-missing',
      path: 'A.md',
      text: 'Completion missing',
      fields: { due: '2026-08-01' },
    },
  ]
  assert.deepEqual(
    filterTasks(datedTasks, filter({ sort: 'completion' }))
      .map((task) => task.text),
    ['Completed earlier', 'Completed later', 'Completion missing'],
  )
  assert.deepEqual(
    filterTasks(datedTasks, filter({ sort: 'completion-desc' }))
      .map((task) => task.text),
    ['Completed later', 'Completed earlier', 'Completion missing'],
  )
})

test('due descending sorting keeps missing and invalid dates last', () => {
  const additional: TaskRecord[] = [
    {
      ...tasks[0],
      id: 'due-missing',
      path: 'A.md',
      text: 'Due missing',
      fields: {},
    },
    {
      ...tasks[0],
      id: 'due-invalid',
      path: 'Z.md',
      text: 'Due invalid',
      fields: { due: 'invalid' },
    },
  ]
  assert.deepEqual(
    filterTasks([...tasks, ...additional], filter({ sort: 'due-desc' }))
      .map((task) => task.text),
    ['Ship beta', 'Send report', 'Due missing', 'Due invalid'],
  )
})

test('task filter presets are cloned and invalid persisted data falls back safely', () => {
  const cloned = cloneTaskPluginData(DEFAULT_TASK_PLUGIN_DATA)
  cloned.presets[0].filter.tags.push('changed')
  assert.deepEqual(DEFAULT_TASK_PLUGIN_DATA.presets[0].filter.tags, [])

  assert.deepEqual(
    parseTaskPluginData({ version: 1, activePresetId: 'missing', presets: [] }),
    DEFAULT_TASK_PLUGIN_DATA,
  )
  const parsed = parseTaskPluginData({
    version: 1,
    activePresetId: 'custom',
    presets: [{
      id: 'custom',
      name: '我的任务',
      filter: {
        completion: 'open',
        query: '发布',
        path: 'Projects',
        tags: ['release'],
        properties: [{ key: 'area', value: 'Product' }],
        sort: 'completion',
      },
    }],
  })
  assert.equal(parsed.activePresetId, 'custom')
  assert.equal(parsed.presets[0].filter.sort, 'completion')
  assert.equal(parsed.presets[0].filter.properties[0].value, 'Product')
})
