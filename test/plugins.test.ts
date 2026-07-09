import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Workspace } from '../src/workspace/workspace.ts';
import { App } from '../src/app.ts';
import { Plugin, PluginManager, PLUGINS_STORAGE_KEY } from '../src/plugins.ts';

class MemoryStorage {
  store = new Map();
  getItem(key) { return this.store.has(key) ? this.store.get(key) : null; }
  setItem(key, value) { this.store.set(key, value); }
}

function makeApp() {
  const ws = new Workspace(new MemoryStorage());
  return { ws, app: new App(ws) };
}

test('loadInitial enables by default; disabled state persists across managers', async () => {
  const { app } = makeApp();
  const storage = new MemoryStorage();
  let loads = 0;
  let unloads = 0;
  class P extends Plugin {
    onload() { loads += 1; }
    onunload() { unloads += 1; }
  }
  const def = { id: 'p1', name: 'P1', description: '', create: (a) => new P(a) };

  const m1 = new PluginManager(app, storage, [def]);
  await m1.loadInitial();
  assert.equal(loads, 1);
  assert.equal(m1.isEnabled('p1'), true);
  assert.deepEqual(m1.list(), [{ definition: def, enabled: true }]);

  m1.disable('p1');
  assert.equal(unloads, 1);
  assert.equal(JSON.parse(storage.getItem(PLUGINS_STORAGE_KEY)).p1, false);

  const m2 = new PluginManager(app, storage, [def]);
  await m2.loadInitial();
  assert.equal(loads, 1); // 禁用状态被记住，不再自动启用
  assert.equal(m2.isEnabled('p1'), false);
});

test('enable is idempotent; disable cleans registered views and event subscriptions', async () => {
  const { ws, app } = makeApp();
  let layoutEvents = 0;
  class P extends Plugin {
    onload() {
      this.registerView('pv', () => ({ el: {} }));
      this.register(this.app.workspace.on('layout-change', () => { layoutEvents += 1; }));
    }
  }
  const m = new PluginManager(app, new MemoryStorage(), [
    { id: 'p', name: 'P', description: '', create: (a) => new P(a) },
  ]);
  await m.enable('p');
  await m.enable('p'); // 幂等：第二次不会重复 registerView（否则会抛重复注册错）

  const leafId = ws.createLeaf({ type: 'pv', title: 'v' });
  assert.ok(ws.getOrCreateViewInstance(leafId));

  m.disable('p');
  assert.equal(ws.getOrCreateViewInstance(leafId), null); // 视图已注销
  const before = layoutEvents;
  ws.toggleSidebar('left');
  assert.equal(layoutEvents, before); // 订阅已清理

  m.disable('p'); // 幂等
  await assert.rejects(m.enable('ghost')); // 未知 id 抛错
});

test('a throwing onload rolls back to disabled and persists', async () => {
  const { app } = makeApp();
  const storage = new MemoryStorage();
  class Bad extends Plugin {
    onload() { throw new Error('boom'); }
  }
  const def = { id: 'bad', name: 'Bad', description: '', create: (a) => new Bad(a) };
  const m = new PluginManager(app, storage, [def]);
  await m.enable('bad'); // 不应 rethrow（console.error 属预期输出）
  assert.equal(m.isEnabled('bad'), false);
  assert.equal(JSON.parse(storage.getItem(PLUGINS_STORAGE_KEY)).bad, false);
});
