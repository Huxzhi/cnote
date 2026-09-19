import assert from 'node:assert/strict'
import { test } from 'node:test'
import { App } from '../src/App.ts'
import { MarkdownEditorPlugin } from '../src/plugins/core/editor/markdownEditor.ts'
import type { MarkdownEditorApi } from '../src/plugins/core/editor/cm6/extensionRegistry.ts'
import { parseMarkdown } from '../src/lib/cm6/parseMarkdown.ts'
import { BacklinksPlugin } from '../src/plugins/core/backlinks/backlinks.ts'
import { BasesPlugin } from '../src/plugins/core/bases/bases.ts'
import { CanvasPlugin } from '../src/plugins/core/canvas/canvas.ts'
import { RecallPlugin } from '../src/plugins/core/recall/recall.ts'
import { addExcalidrawCreateMenuItem } from '../src/plugins/excalidraw/excalidrawPlugin.ts'
import { GlobalGraphPlugin } from '../src/plugins/global-graph/globalGraphPlugin.ts'
import { buildTagTree, TagsPlugin } from '../src/plugins/core/tags/tags.ts'
import {
  searchMarkdownFiles,
  SearchPlugin,
} from '../src/plugins/core/search/search.ts'
import {
  SyncPlugin,
  type SyncApi,
} from '../src/plugins/core/sync/syncPlugin.ts'
import { TestOpfsVault } from './support/opfs.ts'
import {
  resolvedWikiLinkPath,
  wikiLinkClass,
} from '../src/plugins/core/editor/cm6/livePreviewExtension.ts'
import {
  Plugin,
  PluginManager,
  PLUGINS_STORAGE_KEY,
} from '../src/plugins/plugins.ts'
import { View } from '../src/components/View.ts'
import { Component } from '../src/components/Component.ts'
import { Workspace } from '../src/workspace/workspace.ts'

globalThis.document ??= {
  createElement: () => ({
    className: '',
    classList: { toggle() {} },
    addEventListener() {},
    append() {},
  }),
}

class MemoryStorage {
  store = new Map()
  getItem(key) {
    return this.store.has(key) ? this.store.get(key) : null
  }
  setItem(key, value) {
    this.store.set(key, value)
  }
}

test('concurrent enable is shared and disable cancels pending initialization', async () => {
  const { app } = await makeApp()
  let release
  const gate = new Promise<void>(resolve => { release = resolve })
  let loads = 0, cleanups = 0
  class Slow extends Plugin {
    static manifest = { id: 'slow', name: 'Slow', description: '' }
    async onload() { loads++; this.register(() => cleanups++); await gate }
  }
  const manager = new PluginManager(app, new MemoryStorage(), [Slow])
  const first = manager.enable('slow'), second = manager.enable('slow')
  await Promise.resolve()
  const stop = manager.disable('slow')
  release()
  await Promise.all([first, second, stop])
  assert.equal(loads, 1)
  assert.equal(cleanups, 1)
  assert.equal(manager.isEnabled('slow'), false)
  await manager.enable('slow')
  assert.equal(loads, 2)
  await manager.disposeAll()
  assert.equal(cleanups, 2)
  await app.close()
})

test('cleanup errors do not prevent remaining cleanup or repeat it', () => {
  const component = new Component()
  const calls: number[] = []
  component.register(() => calls.push(1))
  component.register(() => { calls.push(2); throw new Error('expected cleanup failure') })
  component.register(() => calls.push(3))
  component.unload()
  component.unload()
  assert.deepEqual(calls, [3, 2, 1])
})

test('dispose waits for pending initialization and cleans active plugins in reverse order', async () => {
  const { app } = await makeApp()
  let release
  const gate = new Promise<void>(resolve => { release = resolve })
  const cleaned: string[] = []
  class First extends Plugin {
    static manifest = { id: 'first', name: 'First', description: '' }
    onload() { this.register(() => cleaned.push('first')) }
  }
  class Second extends Plugin {
    static manifest = { id: 'second', name: 'Second', description: '' }
    onload() { this.register(() => cleaned.push('second')) }
    onunload() { throw new Error('expected onunload failure') }
  }
  class Pending extends Plugin {
    static manifest = { id: 'pending', name: 'Pending', description: '' }
    async onload() { await gate; this.register(() => cleaned.push('pending')) }
  }
  const manager = new PluginManager(app, new MemoryStorage(), [First, Second, Pending])
  await manager.enable('first'); await manager.enable('second')
  const load = manager.enable('pending')
  const stop = manager.disposeAll()
  release()
  await Promise.all([load, stop])
  assert.deepEqual(cleaned, ['pending', 'second', 'first'])
  await manager.enable('first')
  assert.equal(manager.isEnabled('first'), false)
  await app.close()
})

async function makeApp(vault = new TestOpfsVault()) {
  const ws = new Workspace(new MemoryStorage())
  const app = new App(null, vault)
  await app.start({ workspace: ws, condition: 'opfs' })
  return { ws, app }
}

test('loadInitial enables by default; disabled state persists across managers', async () => {
  const { app } = await makeApp()
  const storage = new MemoryStorage()
  let loads = 0
  let unloads = 0
  class P extends Plugin {
    static manifest = { id: 'p1', name: 'P1', description: '' }
    onload() {
      loads += 1
    }
    onunload() {
      unloads += 1
    }
  }

  const m1 = new PluginManager(app, storage, [P])
  await m1.loadInitial()
  assert.equal(loads, 1)
  assert.equal(m1.isEnabled('p1'), true)
  assert.deepEqual(m1.list(), [{ manifest: P.manifest, enabled: true }])

  await m1.disable('p1')
  assert.equal(unloads, 1)
  assert.equal(JSON.parse(storage.getItem(PLUGINS_STORAGE_KEY)).p1, false)

  const m2 = new PluginManager(app, storage, [P])
  await m2.loadInitial()
  assert.equal(loads, 1) // 禁用状态被记住，不再自动启用
  assert.equal(m2.isEnabled('p1'), false)
})

test('enable is idempotent; disable cleans registered views and event subscriptions', async () => {
  const { ws, app } = await makeApp()
  let layoutEvents = 0
  class P extends Plugin {
    static manifest = { id: 'p', name: 'P', description: '' }
    onload() {
      this.registerView('pv', (leaf) => new View(leaf))
      this.register(
        this.app.workspace.on('layout-change', () => {
          layoutEvents += 1
        }),
      )
    }
  }
  const m = new PluginManager(app, new MemoryStorage(), [P])
  await m.enable('p')
  await m.enable('p') // 幂等：第二次不会重复 registerView（否则会抛重复注册错）

  const leafId = ws.createLeaf({ type: 'pv', title: 'v' })
  assert.ok(ws.getOrCreateViewInstance(leafId))

  await m.disable('p')
  assert.equal(ws.getOrCreateViewInstance(leafId), null) // 视图已注销
  const before = layoutEvents
  ws.toggleSidebar('left')
  assert.equal(layoutEvents, before) // 订阅已清理

  await m.disable('p') // 幂等
  await assert.rejects(m.enable('ghost')) // 未知 id 抛错
})

test('a throwing onload rolls back to disabled and persists', async () => {
  const { app } = await makeApp()
  const storage = new MemoryStorage()
  class Bad extends Plugin {
    static manifest = { id: 'bad', name: 'Bad', description: '' }
    onload() {
      throw new Error('boom')
    }
  }
  const m = new PluginManager(app, storage, [Bad])
  await m.enable('bad') // 不应 rethrow（console.error 属预期输出）
  assert.equal(m.isEnabled('bad'), false)
  assert.equal(JSON.parse(storage.getItem(PLUGINS_STORAGE_KEY)).bad, false)
})

test('core plugins load unconditionally, stay out of the settings list, ignore stored disable', async () => {
  const { app } = await makeApp()
  const storage = new MemoryStorage()
  storage.setItem(PLUGINS_STORAGE_KEY, JSON.stringify({ core: false })) // 即便被记为禁用
  let coreLoads = 0
  class Core extends Plugin {
    static manifest = { id: 'core', name: 'Core', description: '' }
    onload() {
      coreLoads += 1
    }
  }
  class Opt extends Plugin {
    static manifest = { id: 'opt', name: 'Opt', description: '' }
    onload() {}
  }
  const m = new PluginManager(app, storage, [Opt], [Core])
  await m.loadInitial()
  assert.equal(coreLoads, 1) // 核心插件无条件加载
  assert.equal(m.isEnabled('core'), true)
  assert.deepEqual(
    m.list().map((e) => e.manifest.id),
    ['opt'],
  ) // 列表里没有核心插件
})

test('sync core plugin exposes device configuration and download action', async () => {
  const local = new TestOpfsVault({ 'A.md': '# A' })
  const { app, ws } = await makeApp(local)
  const manager = new PluginManager(
    app,
    new MemoryStorage(),
    [],
    [SyncPlugin],
  )

  await manager.loadInitial()
  const api = app.getPluginApi<SyncApi>('sync')
  assert.ok(api)
  assert.deepEqual(api.getConfig(), { provider: 'none' })
  await api.updateConfig({
    provider: 'github',
    owner: 'owner',
    repository: 'notes',
    branch: 'main',
    rootPath: '',
    token: 'secret',
  })
  assert.equal(api.getConfig().provider, 'github')
  assert.equal(
    ws.getRibbonActions().find((action) => action.id === 'sync')?.position,
    'bottom',
  )

  await manager.disposeAll()
  assert.equal(app.getPluginApi('sync'), null)
  assert.equal(ws.getRibbonActions().some((action) => action.id === 'sync'), false)
})

test('optional plugins can default to disabled until explicitly enabled', async () => {
  const { app } = await makeApp()
  const storage = new MemoryStorage()
  class Heavy extends Plugin {
    static manifest = {
      id: 'heavy',
      name: 'Heavy',
      description: '',
      defaultEnabled: false,
    }
    onload() {}
  }
  const manager = new PluginManager(app, storage, [Heavy])
  await manager.loadInitial()
  assert.equal(manager.isEnabled('heavy'), false)
  await manager.enable('heavy')
  assert.equal(manager.isEnabled('heavy'), true)
})

test('Plugin loadData/saveData round-trip through the app plugin-data store', async () => {
  const dataStore = {
    map: new Map(),
    async readPluginData(id) {
      return this.map.has(id) ? this.map.get(id) : null
    },
    async writePluginData(id, data) {
      this.map.set(id, data)
    },
  }
  const ws = new Workspace(new MemoryStorage())
  const app = new App(null, new TestOpfsVault())
  await app.start({ workspace: ws, pluginData: dataStore })
  let loaded = 'unset'
  class P extends Plugin {
    static manifest = { id: 'pd', name: 'PD', description: '' }
    async onload() {
      loaded = await this.loadData()
      await this.saveData([1, 2, 3])
    }
  }
  const m = new PluginManager(app, new MemoryStorage(), [P])
  await m.enable('pd')
  assert.equal(loaded, null) // 首次无数据
  assert.deepEqual(dataStore.map.get('pd'), [1, 2, 3]) // 写入到位
})

test('disposeAll unloads active plugins without touching persisted enabled-state', async () => {
  const { app } = await makeApp()
  const storage = new MemoryStorage()
  let unloads = 0
  class Core extends Plugin {
    static manifest = { id: 'c', name: 'C', description: '' }
    onload() {}
    onunload() {
      unloads += 1
    }
  }
  const m = new PluginManager(app, storage, [], [Core])
  await m.loadInitial()
  assert.equal(m.isEnabled('c'), true)
  await m.disposeAll()
  assert.equal(unloads, 1)
  assert.equal(m.isEnabled('c'), false)
  assert.equal(storage.getItem(PLUGINS_STORAGE_KEY), null) // disposeAll 不写存储
})

test('independent markdown parser extracts links, tags, and structured lists', () => {
  const parsed = parseMarkdown(
    '# 标题\n上一行\n#tag [[Note#Part|显示名]]\n下一行\n- [ ] task',
  )
  assert.deepEqual(parsed.inlineTags, ['tag'])
  assert.deepEqual(parsed.tagReferences[0], {
    tag: 'tag',
    source: 'inline',
    context: {
      before: '上一行',
      line: '#tag [[Note#Part|显示名]]',
      after: '下一行',
    },
    from: 9,
    to: 13,
  })
  assert.equal(parsed.outLinks[0].target, 'Note.md')
  assert.equal(parsed.outLinks[0].anchor, 'Part')
  assert.equal(parsed.outLinks[0].alias, '显示名')
  assert.deepEqual(parsed.outLinks[0].context, {
    before: '上一行',
    line: '#tag [[Note#Part|显示名]]',
    after: '下一行',
  })
  assert.equal(parsed.lists[0].kind, 'task')
  assert.equal(parsed.lists[0].heading, '标题')

  const bujo = parseMarkdown('- -  event\n- parent\n  - child')
  assert.equal(bujo.lists.length, 3)
  assert.deepEqual(bujo.lists[0], {
    kind: 'bujo',
    text: 'event',
    visual: 'event',
    line: 0,
    lineCount: 1,
    heading: null,
    parent: null,
    children: [],
    symbol: '-',
    signifier: '-',
    status: null,
    checked: false,
    fields: {},
    tags: [],
  })
  assert.deepEqual(
    bujo.lists.slice(1).map((item) => [item.line, item.text]),
    [[1, 'parent'], [2, 'child']],
  )
  assert.equal(bujo.lists[1].parent, null)
  assert.equal(bujo.lists[2].parent, 1)
  assert.equal(bujo.lists[1].children[0], bujo.lists[2])

  const headed = parseMarkdown(
    '- before\n# Project\n- first\n\nDetails\n---\n- second',
  )
  assert.deepEqual(
    headed.lists.map((item) => item.heading),
    [null, 'Project', 'Details'],
  )
})

test('wiki links use different classes for resolved and unresolved targets', () => {
  const resolveLink = (target) =>
    target === 'Known'
      ? { kind: 'resolved', path: 'Known.md', via: 'path' }
      : target === 'Ambiguous'
        ? { kind: 'ambiguous', candidates: [] }
        : { kind: 'missing' }

  assert.equal(
    wikiLinkClass('Known', resolveLink),
    'cm-wikilink cm-wikilink--resolved',
  )
  assert.equal(
    wikiLinkClass('Missing', resolveLink),
    'cm-wikilink cm-wikilink--unresolved',
  )
  assert.equal(
    wikiLinkClass('Ambiguous', resolveLink),
    'cm-wikilink cm-wikilink--unresolved',
  )
  assert.equal(resolvedWikiLinkPath('Known#Part', (target) =>
    target === 'Known#Part'
      ? { kind: 'resolved', path: 'Known.md', via: 'path' }
      : { kind: 'missing' },
  ), 'Known.md')
  assert.equal(resolvedWikiLinkPath('Missing', resolveLink), null)
})

test('backlinks core plugin registers one default right sidebar view', async () => {
  const { app, ws } = await makeApp()
  const manager = new PluginManager(
    app,
    new MemoryStorage(),
    [],
    [BacklinksPlugin],
  )

  await manager.loadInitial()
  const leaves = ws.listLeaves().filter((leaf) => leaf.view.type === 'backlinks')
  assert.equal(leaves.length, 1)
  assert.equal(leaves[0].region, 'right')

  await manager.disposeAll()
})

test('tags plugin builds nested tag counts and registers a right sidebar view', async () => {
  assert.deepEqual(buildTagTree([
    { path: 'A.md', tags: ['project/work', 'topic'] },
    { path: 'B.md', tags: ['project', 'project/home'] },
    { path: 'C.md', tags: ['project/work'] },
  ]), [
    {
      name: 'project',
      tag: 'project',
      directCount: 1,
      count: 3,
      children: [
        {
          name: 'home',
          tag: 'project/home',
          directCount: 1,
          count: 1,
          children: [],
        },
        {
          name: 'work',
          tag: 'project/work',
          directCount: 2,
          count: 2,
          children: [],
        },
      ],
    },
    { name: 'topic', tag: 'topic', directCount: 1, count: 1, children: [] },
  ])

  const { app, ws } = await makeApp()
  const manager = new PluginManager(
    app,
    new MemoryStorage(),
    [],
    [MarkdownEditorPlugin, TagsPlugin],
  )
  await manager.loadInitial()
  assert.equal(
    ws.listLeaves().filter((leaf) => leaf.view.type === 'tags').length,
    1,
  )
  assert.equal(
    ws.listLeaves().find((leaf) => leaf.view.type === 'tags')?.region,
    'right',
  )
  const editor = app.getPluginApi<MarkdownEditorApi>('markdown-editor')!
  assert.throws(
    () => editor.registerExtension('tags:inline-tags', () => []),
    /already registered/,
  )
  await manager.disposeAll()
})

test('Recall registers a CM6 extension and toggles Markdown leaf state', async () => {
  const { app, ws } = await makeApp()
  const manager = new PluginManager(
    app,
    new MemoryStorage(),
    [],
    [MarkdownEditorPlugin, RecallPlugin],
  )
  await manager.loadInitial()
  const leafId = ws.createLeaf({
    type: 'markdown',
    title: 'Note.md',
    state: { path: 'Note.md', mode: 'edit', embedded: false },
  })
  ws.setActiveLeaf(leafId)

  assert.equal(
    app.commands.executeCommandById('recall:toggle-mode'),
    true,
  )
  assert.equal(ws.getLeafById(leafId).view.state.recall, true)
  assert.equal(ws.getLeafById(leafId).view.state.mode, 'view')
  assert.equal(
    app.commands.executeCommandById('recall:toggle-mode'),
    true,
  )
  assert.equal('recall' in ws.getLeafById(leafId).view.state, false)
  assert.equal(ws.getLeafById(leafId).view.state.mode, 'view')

  const modeMenuTitles: string[] = []
  ws.buildTabModeMenu({
    addItem(configure) {
      const item = {
        setTitle(title) {
          modeMenuTitles.push(title)
          return this
        },
        setChecked() {
          return this
        },
        onClick() {
          return this
        },
      }
      configure(item)
      return this
    },
  }, leafId)
  assert.deepEqual(modeMenuTitles, ['回忆模式'])

  await manager.disposeAll()
})

test('Bases and Canvas are independent file-view plugins', async () => {
  const { app, ws } = await makeApp()
  const manager = new PluginManager(
    app,
    new MemoryStorage(),
    [],
    [MarkdownEditorPlugin, BasesPlugin, CanvasPlugin],
  )

  await manager.loadInitial()
  assert.equal(ws.getFileViewType('Projects.base'), 'base')
  assert.equal(ws.getFileViewType('Board.canvas'), 'canvas')
  assert.equal(ws.getFileViewType('Note.md'), 'markdown')
  assert.equal(ws.getFileDisplayViewType('Projects.base'), 'base')
  assert.equal(ws.getFileDisplayViewType('Board.canvas'), 'canvas')
  assert.ok(app.commands.listCommands().some((command) =>
    command.id === 'bases:create'
  ))
  assert.ok(app.commands.listCommands().some((command) =>
    command.id === 'canvas:create'
  ))

  const fileMenuTitles: string[] = []
  const fileMenu = {
    addItem(configure) {
      const item = {
        setTitle(title) {
          fileMenuTitles.push(title)
          return this
        },
        setIcon() {
          return this
        },
        onClick() {
          return this
        },
      }
      configure(item)
      return this
    },
  }
  ws.buildFileMenu(fileMenu, {
    kind: 'folder',
    name: 'Projects',
    path: 'Projects',
  })
  assert.deepEqual(fileMenuTitles, ['新建 Base', '新建 Canvas'])

  await manager.disposeAll()
  assert.equal(ws.getFileViewType('Projects.base'), 'markdown')
  assert.equal(ws.getFileViewType('Board.canvas'), 'markdown')

  fileMenuTitles.length = 0
  ws.buildFileMenu(fileMenu, {
    kind: 'folder',
    name: 'Projects',
    path: 'Projects',
  })
  assert.deepEqual(fileMenuTitles, [])
})

test('Excalidraw contributes a create action for the selected file folder', () => {
  const titles: string[] = []
  const directories: string[] = []
  const menu = {
    addItem(configure) {
      const item = {
        setTitle(title) {
          titles.push(title)
          return this
        },
        setIcon() {
          return this
        },
        onClick(callback) {
          callback()
          return this
        },
      }
      configure(item)
      return this
    },
  }

  addExcalidrawCreateMenuItem(
    menu,
    { kind: 'file', name: 'Note.md', path: 'Projects/Note.md' },
    (dir) => directories.push(dir),
  )

  assert.deepEqual(titles, ['新建 Excalidraw'])
  assert.deepEqual(directories, ['Projects'])
})

test('global graph is optional and opens its page from the ribbon', async () => {
  const { app, ws } = await makeApp()
  const manager = new PluginManager(
    app,
    new MemoryStorage(),
    [GlobalGraphPlugin],
  )
  await manager.loadInitial()

  assert.deepEqual(manager.list().map((entry) => entry.manifest.id), [
    'global-graph',
  ])
  assert.equal(
    ws.listLeaves().some((leaf) => leaf.view.type === 'global-graph'),
    false,
  )
  ws.getRibbonActions().find((action) => action.id === 'global-graph')?.onClick()
  assert.equal(
    ws.listLeaves().some((leaf) => leaf.view.type === 'global-graph'),
    true,
  )
  await manager.disposeAll()
})

test('search plugin searches paths and content without retaining file bodies', async () => {
  const vault = new TestOpfsVault({
    'Alpha.md': 'first line\nShared phrase here',
    'notes/Beta.md': 'shared phrase again\nlast line',
  })
  const results = await searchMarkdownFiles(
    vault,
    [{ path: 'Alpha.md' }, { path: 'notes/Beta.md' }],
    'shared phrase',
    new AbortController().signal,
  )
  assert.deepEqual(results, [
    {
      path: 'Alpha.md',
      line: 1,
      text: 'Shared phrase here',
      kind: 'content',
    },
    {
      path: 'notes/Beta.md',
      line: 0,
      text: 'shared phrase again',
      kind: 'content',
    },
  ])

  const tagged = await searchMarkdownFiles(
    vault,
    [
      { path: 'Alpha.md', tags: ['project'] },
      { path: 'notes/Beta.md', tags: ['project/work'] },
    ],
    'tag:#project',
    new AbortController().signal,
  )
  assert.deepEqual(tagged.map((result) => result.path), [
    'Alpha.md',
    'notes/Beta.md',
  ])

  const { app, ws } = await makeApp()
  const manager = new PluginManager(app, new MemoryStorage(), [], [SearchPlugin])
  await manager.loadInitial()
  const leaves = ws.listLeaves().filter((leaf) => leaf.view.type === 'search')
  assert.equal(leaves.length, 1)
  assert.equal(leaves[0].region, 'left')
  assert.equal(
    app.commands.listCommands().some((command) => command.id === 'search:open'),
    true,
  )
})
