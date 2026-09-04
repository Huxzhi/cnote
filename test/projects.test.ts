import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ListItem } from '../src/metadata/types.ts'
import {
  DEFAULT_PROJECT_PLUGIN_DATA,
  parseProjectPluginData,
  parseProjectRoots,
} from '../src/plugins/projects/projectData.ts'
import {
  DEFAULT_PROJECT_STATUS_SETTINGS,
  collectProjects,
  filterProjects,
  type ProjectFilter,
  type ProjectSourceFile,
} from '../src/plugins/projects/projectQuery.ts'

function task(
  line: number,
  text: string,
  fields: Record<string, string> = {},
  checked = false,
): ListItem {
  return {
    kind: 'task',
    text,
    visual: text,
    line,
    lineCount: 1,
    heading: null,
    parent: null,
    children: [],
    symbol: '-',
    signifier: checked ? 'x' : ' ',
    status: checked ? 'x' : ' ',
    checked,
    fields,
    tags: [],
  }
}

function note(
  path: string,
  frontmatter: Record<string, unknown> = {},
  lists: ListItem[] = [],
  tags: string[] = [],
): ProjectSourceFile {
  return { path, frontmatter, lists, tags }
}

const collection = collectProjects({
  roots: ['200-Projects'],
  status: DEFAULT_PROJECT_STATUS_SETTINGS,
  folders: [
    { path: '200-Projects', name: '200-Projects' },
    { path: '200-Projects/回国准备', name: '回国准备' },
    { path: '200-Projects/回国准备/资料', name: '资料' },
    { path: '200-Projects/论文研究', name: '论文研究' },
    { path: '200-Projects/只有资料', name: '只有资料' },
    { path: 'Archive', name: 'Archive' },
  ],
  entries: [
    { path: '200-Projects/回国准备/回国准备.md', mtime: 100 },
    { path: '200-Projects/回国准备/人员统计.md', mtime: 300 },
    { path: '200-Projects/论文研究/README.md', mtime: 200 },
    { path: 'Archive/独立项目.md', mtime: 400 },
  ],
  files: [
    note('200-Projects/回国准备/回国准备.md', {
      type: 'project',
      status: 'active',
      area: '中日班级管理',
      due: '2026-08-31',
    }, [], ['教学', '回国事务']),
    note('200-Projects/回国准备/人员统计.md', {}, [
      task(1, '提醒未填写人员'),
      task(2, '这个显式字段优先归到论文', { project: '[[论文研究]]' }),
      task(3, '错误的显式项目不会按目录兜底', { project: '[[不存在]]' }),
    ]),
    note('200-Projects/论文研究/README.md', {
      status: 'planning',
      area: '研究',
      due: '2026-10-01',
    }, [task(1, '完成提纲', {}, true)], ['教学/论文']),
    note('200-Projects/只有资料/记录.md'),
    note('Daily/2026-09-03.md', {}, [
      task(1, '跨目录显式归属', { project: '[[回国准备]]' }),
      task(2, '普通未归属任务'),
    ]),
    note('Archive/独立项目.md', {
      type: 'project',
      title: '独立项目',
      status: 'on-hold',
    }),
  ],
  resolveLink: (target) => ({
    回国准备: '200-Projects/回国准备/回国准备.md',
    论文研究: '200-Projects/论文研究/README.md',
  })[target] ?? null,
})

function filter(overrides: Partial<ProjectFilter> = {}): ProjectFilter {
  return {
    status: 'all',
    query: '',
    tags: [],
    area: '',
    sort: 'name',
    ...overrides,
  }
}

test('project collection discovers first-level candidates and explicit project notes', () => {
  assert.deepEqual(
    collection.projects.map((project) => [
      project.name,
      project.configured,
      project.status,
      project.folderPath,
    ]),
    [
      ['独立项目', true, 'on-hold', null],
      ['回国准备', true, 'active', '200-Projects/回国准备'],
      ['论文研究', true, 'planning', '200-Projects/论文研究'],
      ['只有资料', false, null, '200-Projects/只有资料'],
    ],
  )
})

test('task assignment prefers explicit project then falls back to containing folder', () => {
  const byName = new Map(collection.projects.map((project) => [project.name, project]))
  assert.deepEqual(
    byName.get('回国准备')?.tasks.map((item) => item.text),
    ['提醒未填写人员', '跨目录显式归属'],
  )
  assert.deepEqual(
    byName.get('论文研究')?.tasks.map((item) => item.text),
    ['这个显式字段优先归到论文', '完成提纲'],
  )
  assert.deepEqual(
    collection.unassignedTasks.map((item) => item.text),
    ['错误的显式项目不会按目录兜底', '普通未归属任务'],
  )
})

test('project filter uses status, area and descendant tags while sorting due dates', () => {
  assert.deepEqual(
    filterProjects(collection.projects, filter({ tags: ['教学'] }))
      .map((project) => project.name),
    ['回国准备', '论文研究'],
  )
  assert.deepEqual(
    filterProjects(collection.projects, filter({ area: '班级' }))
      .map((project) => project.name),
    ['回国准备'],
  )
  assert.deepEqual(
    filterProjects(collection.projects, filter({ sort: 'due-desc' }))
      .map((project) => project.name),
    ['论文研究', '回国准备', '独立项目', '只有资料'],
  )
  assert.deepEqual(
    filterProjects(collection.projects, filter({ status: 'candidate' }))
      .map((project) => project.name),
    ['只有资料'],
  )
})

test('project plugin data normalizes roots and resets unsupported persisted data', () => {
  assert.deepEqual(
    parseProjectRoots(' /200-Projects/，Work\\Projects\n.cnote\n200-Projects'),
    ['200-Projects', 'Work/Projects'],
  )
  assert.deepEqual(parseProjectPluginData({ version: 2 }), DEFAULT_PROJECT_PLUGIN_DATA)
  assert.deepEqual(
    parseProjectPluginData({ version: 1, roots: ['Projects'], filter: {} }).status,
    DEFAULT_PROJECT_STATUS_SETTINGS,
  )
})

test('project status key and values can be configured without changing internal states', () => {
  const localized = collectProjects({
    roots: ['Projects'],
    status: {
      key: '项目状态',
      values: {
        active: '进行中',
        planning: '计划中',
        'on-hold': '暂停',
        completed: '已完成',
        archived: '已归档',
      },
    },
    folders: [
      { path: 'Projects', name: 'Projects' },
      { path: 'Projects/发布', name: '发布' },
    ],
    entries: [],
    files: [note('Projects/发布/发布.md', {
      type: 'project',
      项目状态: '进行中',
    })],
  })

  assert.equal(localized.projects[0].status, 'active')
  const parsed = parseProjectPluginData({
    version: 1,
    roots: ['Projects'],
    status: {
      key: 'phase',
      values: {
        active: 'doing',
        planning: 'todo',
        'on-hold': 'paused',
        completed: 'done',
        archived: 'stored',
      },
    },
    filter: {},
  })
  assert.equal(parsed.status.key, 'phase')
  assert.equal(parsed.status.values.completed, 'done')
})
