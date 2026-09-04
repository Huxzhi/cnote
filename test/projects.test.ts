import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ListItem } from '../src/metadata/types.ts'
import type { WikiLinkInfo } from '../src/metadata/types.ts'
import { createMetadataContentParser } from '../src/metadata/metadataParser.ts'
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
import {
  findProjectCodeFolders,
  isPathInsideFolder,
  isProjectCodeFile,
  isProjectMarkdownFile,
} from '../src/plugins/projects/projectCodeFiles.ts'
import {
  joinExternalVaultPath,
  readExternalVaultRoot,
  vscodeFileUrl,
  writeExternalVaultRoot,
  type ProjectExternalStorage,
} from '../src/plugins/projects/projectExternalOpen.ts'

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
  links: WikiLinkInfo[] = [],
): ProjectSourceFile {
  return { path, frontmatter, lists, tags, links }
}

test('project code files collapse only for known code names and extensions', () => {
  assert.equal(isProjectCodeFile('200-Projects/App/src/main.ts'), true)
  assert.equal(isProjectCodeFile('200-Projects/App/Dockerfile'), true)
  assert.equal(isProjectCodeFile('200-Projects/App/.gitignore'), true)
  assert.equal(isProjectCodeFile('200-Projects/App/README.md'), false)
  assert.equal(isProjectCodeFile('200-Projects/App/design.canvas'), false)
  assert.equal(isProjectMarkdownFile('200-Projects/App/README.md'), true)
  assert.equal(isProjectMarkdownFile('200-Projects/App/drawing.excalidraw.md'), true)
  assert.equal(isProjectMarkdownFile('200-Projects/App/readme.mdx'), false)
  assert.equal(isPathInsideFolder('200-Projects/App/src/main.ts', '200-Projects/App'), true)
  assert.equal(isPathInsideFolder('200-Projects/Application/main.ts', '200-Projects/App'), false)
})

test('project code folders use the parent of src or package.json as their root', () => {
  const files = [
    { path: 'Projects/App/App.md' },
    { path: 'Projects/App/package.json' },
    { path: 'Projects/App/src/main.ts' },
    { path: 'Projects/App/packages/web/package.json' },
    { path: 'Projects/App/packages/web/src/app.tsx' },
    { path: 'Projects/App/docs/guide.md' },
  ]
  const roots = findProjectCodeFolders(files, 'Projects/App')
  assert.deepEqual(roots.map((root) => root.path), ['Projects/App'])
  assert.deepEqual(roots[0].files.map((file) => file.path), files.map((file) => file.path))
  assert.deepEqual(roots[0].languages, ['JavaScript/TypeScript'])

  const splitRoots = findProjectCodeFolders([
    { path: 'Projects/Mixed/frontend/src/main.ts' },
    { path: 'Projects/Mixed/backend/package.json' },
    { path: 'Projects/Mixed/notes/README.md' },
  ], 'Projects/Mixed')
  assert.deepEqual(splitRoots.map((root) => root.path), [
    'Projects/Mixed/backend',
    'Projects/Mixed/frontend',
  ])
})

test('project code folders recognize common language manifests', () => {
  const roots = findProjectCodeFolders([
    { path: 'Projects/Mixed/python/requirements.txt' },
    { path: 'Projects/Mixed/python/app.py' },
    { path: 'Projects/Mixed/native/CMakeLists.txt' },
    { path: 'Projects/Mixed/native/main.c' },
    { path: 'Projects/Mixed/server/pom.xml' },
    { path: 'Projects/Mixed/server/src/App.java' },
    { path: 'Projects/Mixed/dotnet/App.csproj' },
    { path: 'Projects/Mixed/dotnet/Program.cs' },
  ], 'Projects/Mixed')
  assert.deepEqual(roots.map((root) => [root.path, root.languages]), [
    ['Projects/Mixed/dotnet', ['.NET']],
    ['Projects/Mixed/native', ['C/C++']],
    ['Projects/Mixed/python', ['Python']],
    ['Projects/Mixed/server', ['Java']],
  ])
})

test('external project roots are device-local per vault and build VS Code paths', () => {
  const values = new Map<string, string>()
  const storage: ProjectExternalStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  }
  assert.equal(writeExternalVaultRoot('vault-a', 'C:\\Notes\\', storage), true)
  assert.equal(readExternalVaultRoot('vault-a', storage), 'C:\\Notes')
  assert.equal(readExternalVaultRoot('vault-b', storage), '')
  assert.equal(writeExternalVaultRoot('vault-b', 'relative/path', storage), false)
  assert.equal(
    joinExternalVaultPath('C:\\Notes', '200-Projects/App'),
    'C:\\Notes\\200-Projects\\App',
  )
  assert.equal(joinExternalVaultPath('C:\\', 'App'), 'C:\\App')
  assert.equal(joinExternalVaultPath('/', 'App'), '/App')
  assert.equal(joinExternalVaultPath('/Users/me/Notes', '../outside'), null)
  assert.equal(
    vscodeFileUrl('C:\\Notes\\项目 #1'),
    'vscode://file/C:/Notes/%E9%A1%B9%E7%9B%AE%20%231',
  )
})

function link(target: string, line: string): WikiLinkInfo {
  return {
    target,
    headingPath: [],
    lineTags: [],
    context: { before: null, line, after: null },
    from: 0,
    to: target.length,
  }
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
    { path: '200-Projects/回国准备/回国准备.md', mtime: 100, kind: 'file' },
    { path: '200-Projects/回国准备/人员统计.md', mtime: 300, kind: 'file' },
    { path: '200-Projects/回国准备/附件.pdf', mtime: 250, kind: 'file' },
    { path: '200-Projects/论文研究/README.md', mtime: 200, kind: 'file' },
    { path: '200-Projects/只有资料/记录.md', mtime: 150, kind: 'file' },
    { path: 'Archive/独立项目.md', mtime: 400, kind: 'file' },
    { path: 'Daily/2026-09-03.md', mtime: 500, kind: 'file' },
    { path: 'Reference/外部归属.md', mtime: 450, kind: 'file' },
    { path: 'Reference/直接提及.md', mtime: 460, kind: 'file' },
    { path: 'Reference/政策.md', mtime: 420, kind: 'file' },
  ],
  files: [
    note('200-Projects/回国准备/回国准备.md', {
      type: 'project',
      status: 'active',
      area: '中日班级管理',
      due: '2026-08-31',
    }, [], ['教学', '回国事务'], [
      link('Reference/政策.md', '依据 [[Reference/政策]] 整理通知。'),
    ]),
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
    note('Reference/外部归属.md', {
      projects: ['[[回国准备]]', '[[论文研究]]'],
    }),
    note('Reference/直接提及.md', {}, [], [], [
      link('回国准备.md', '相关项目是 [[回国准备]]。'),
    ]),
    note('Reference/政策.md'),
    note('Archive/独立项目.md', {
      type: 'project',
      title: '独立项目',
      status: 'on-hold',
    }),
  ],
  resolveLink: (target) => ({
    回国准备: '200-Projects/回国准备/回国准备.md',
    '回国准备.md': '200-Projects/回国准备/回国准备.md',
    论文研究: '200-Projects/论文研究/README.md',
    'Reference/政策.md': 'Reference/政策.md',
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

test('project files combine home, folder entries and explicit frontmatter membership', () => {
  const project = collection.projects.find((candidate) => candidate.name === '回国准备')!
  assert.deepEqual(
    project.files.map((file) => [file.path, file.source]),
    [
      ['200-Projects/回国准备/回国准备.md', 'home'],
      ['200-Projects/回国准备/附件.pdf', 'folder'],
      ['200-Projects/回国准备/人员统计.md', 'folder'],
      ['Reference/外部归属.md', 'explicit'],
    ],
  )
  const research = collection.projects.find((candidate) => candidate.name === '论文研究')!
  assert.deepEqual(
    research.files.map((file) => [file.path, file.source]),
    [
      ['200-Projects/论文研究/README.md', 'home'],
      ['Reference/外部归属.md', 'explicit'],
    ],
  )
})

test('related mentions include only direct links crossing the project boundary', () => {
  const project = collection.projects.find((candidate) => candidate.name === '回国准备')!
  assert.deepEqual(
    project.mentions.map((mention) => [
      mention.kind,
      mention.sourcePath,
      mention.targetPath,
    ]),
    [
      ['daily', 'Daily/2026-09-03.md', '200-Projects/回国准备/回国准备.md'],
      ['incoming', 'Reference/直接提及.md', '200-Projects/回国准备/回国准备.md'],
      ['outgoing', '200-Projects/回国准备/回国准备.md', 'Reference/政策.md'],
    ],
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
    entries: [{ path: 'Projects/发布/发布.md', mtime: 10, kind: 'file' }],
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

test('real metadata parsing recognizes frontmatter type project instead of an inline tag', () => {
  const parser = createMetadataContentParser()
  const declared = parser.parse(
    '---\ntype: project\nstatus: active\n---\n\n# Declared',
    'declared-hash',
  )
  const tagged = parser.parse('# Tagged\n\n#type/project', 'tagged-hash')
  const parsed = collectProjects({
    roots: ['Projects'],
    status: DEFAULT_PROJECT_STATUS_SETTINGS,
    folders: [],
    entries: [
      { path: 'Notes/Declared.md', mtime: 1, kind: 'file' },
      { path: 'Notes/Tagged.md', mtime: 1, kind: 'file' },
    ],
    files: [
      { path: 'Notes/Declared.md', ...declared },
      { path: 'Notes/Tagged.md', ...tagged },
    ],
  })

  assert.deepEqual(parsed.projects.map((project) => project.name), ['Declared'])
})

test('a project task in a dated note becomes a daily project mention', () => {
  const parser = createMetadataContentParser()
  const project = parser.parse(
    '---\ntype: project\nstatus: active\n---\n\n# Demo',
    'project-hash',
  )
  const daily = parser.parse(
    '- [ ] 推进项目 [project:: [[Demo]]]',
    'daily-hash',
  )
  const parsed = collectProjects({
    roots: [],
    status: DEFAULT_PROJECT_STATUS_SETTINGS,
    folders: [],
    entries: [
      { path: 'Projects/Demo.md', mtime: 1, kind: 'file' },
      { path: 'Daily/2026-09-04.md', mtime: 2, kind: 'file' },
    ],
    files: [
      { path: 'Projects/Demo.md', ...project },
      { path: 'Daily/2026-09-04.md', ...daily },
    ],
    resolveLink: (target) => target === 'Demo'
      ? 'Projects/Demo.md'
      : null,
  })

  assert.equal(daily.links.length, 0)
  assert.equal(parsed.projects[0].tasks.length, 1)
  assert.deepEqual(
    parsed.projects[0].mentions.map((mention) => mention.kind),
    ['daily'],
  )
})
