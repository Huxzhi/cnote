import assert from 'node:assert/strict'
import { test } from 'node:test'
import { App } from '../src/App.ts'
import { MarkdownEditorPlugin } from '../src/plugins/core/editor/markdownEditor.ts'
import {
  Plugin,
  PluginManager,
  PLUGINS_STORAGE_KEY,
} from '../src/plugins/plugins.ts'
import { View } from '../src/components/View.ts'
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

function makeApp() {
  const ws = new Workspace(new MemoryStorage())
  return { ws, app: new App(ws) }
}

test('loadInitial enables by default; disabled state persists across managers', async () => {
  const { app } = makeApp()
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

  m1.disable('p1')
  assert.equal(unloads, 1)
  assert.equal(JSON.parse(storage.getItem(PLUGINS_STORAGE_KEY)).p1, false)

  const m2 = new PluginManager(app, storage, [P])
  await m2.loadInitial()
  assert.equal(loads, 1) // 禁用状态被记住，不再自动启用
  assert.equal(m2.isEnabled('p1'), false)
})

test('enable is idempotent; disable cleans registered views and event subscriptions', async () => {
  const { ws, app } = makeApp()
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

  m.disable('p')
  assert.equal(ws.getOrCreateViewInstance(leafId), null) // 视图已注销
  const before = layoutEvents
  ws.toggleSidebar('left')
  assert.equal(layoutEvents, before) // 订阅已清理

  m.disable('p') // 幂等
  await assert.rejects(m.enable('ghost')) // 未知 id 抛错
})

test('a throwing onload rolls back to disabled and persists', async () => {
  const { app } = makeApp()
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
  const { app } = makeApp()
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
  const app = new App(ws, dataStore)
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
  const { app } = makeApp()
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
  m.disposeAll()
  assert.equal(unloads, 1)
  assert.equal(m.isEnabled('c'), false)
  assert.equal(storage.getItem(PLUGINS_STORAGE_KEY), null) // disposeAll 不写存储
})

test('core editor plugin exposes markdown parse API and unregisters it on dispose', async () => {
  const { app } = makeApp()
  const m = new PluginManager(
    app,
    new MemoryStorage(),
    [],
    [MarkdownEditorPlugin],
  )

  assert.equal(app.getPluginApi('markdown-editor'), null)
  await m.loadInitial()

  const api = app.getPluginApi('markdown-editor')
  assert.ok(api)
  const parsed = api.parseMarkdown(
    '# 标题\n\n#tag [[Note#Part|显示名]]\n- [ ] task',
  )
  assert.deepEqual(parsed.inlineTags, ['tag'])
  assert.equal(parsed.outLinks[0].target, 'Note.md')
  assert.equal(parsed.outLinks[0].anchor, 'Part')
  assert.equal(parsed.outLinks[0].alias, '显示名')
  assert.equal(parsed.lists[0].task, true)

  m.disposeAll()
  assert.equal(app.getPluginApi('markdown-editor'), null)
})
