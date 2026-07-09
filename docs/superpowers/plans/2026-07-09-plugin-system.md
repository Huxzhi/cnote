# Plugin System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Plugins that register their own views/events/ribbon icons with automatic cleanup on disable, an enable/disable settings UI with persistence, and a real demo plugin (最近文件).

**Architecture:** `App` (src/app.ts) bundles workspace + vault + app actions and absorbs main.ts's ad-hoc wiring. The container gains `unregisterView` and a ribbon-actions API. `Plugin extends Component` gets auto-cleanup helpers; `PluginManager` owns enable/disable + `cnote:plugins` persistence and emits `change` for the settings view.

**Tech Stack:** no new dependencies. `node --test` for workspace additions / App / manager; settings view + demo plugin verified manually (standing no-headless-E2E instruction).

Reference spec: `docs/superpowers/specs/2026-07-09-plugin-system-design.md`

## Global Constraints

- `unregisterView(type)`: silently no-ops when the type isn't registered; destroys live instances of that type; commits a non-persisting full layout-change.
- `addRibbonAction`: duplicate id throws; returns a remover; add and remove both commit non-persisting `['ribbon']` changes. Built-in ribbon items stay hardcoded in views and render before registered actions.
- Plugin default state is **enabled** (`stored[id] ?? true`); enable/disable persist immediately under `cnote:plugins`; `enable` on an unknown id throws; `enable`/`disable` are idempotent; a throwing `onload` rolls back (`plugin.unload()`), persists disabled, logs `console.error`, does not rethrow.
- Settings view and its ribbon entry are core, not a plugin.
- `erasableSyntaxOnly`: no constructor parameter properties — assign fields manually.

---

### Task 1: Workspace — unregisterView + ribbon actions

**Files:**
- Modify: `src/workspace/workspace.ts`
- Modify: `src/workspace/views.ts`
- Modify: `test/workspace.test.ts`

**Interfaces:**
- Produces: `export interface RibbonAction { id: string; title: string; icon: IconNode; onClick: () => void }`; `Workspace.unregisterView(type: string): void`; `Workspace.addRibbonAction(action: RibbonAction): () => void`; `Workspace.getRibbonActions(): readonly RibbonAction[]`. Tasks 3–4 consume.

- [ ] **Step 1: Append failing tests to `test/workspace.test.ts`**

```ts
test('unregisterView destroys instances and falls back to placeholder until re-registered', () => {
  const { ws } = makeWs();
  let destroyed = 0;
  ws.registerView('x', () => ({ el: {}, destroy: () => { destroyed += 1; } }));
  const id = ws.createLeaf({ type: 'x', title: 'a' });
  assert.ok(ws.getOrCreateViewInstance(id));
  ws.unregisterView('x');
  assert.equal(destroyed, 1);
  assert.equal(ws.getOrCreateViewInstance(id), null);
  ws.unregisterView('x'); // 幂等：未注册时静默
  ws.registerView('x', () => ({ el: {} }));
  assert.ok(ws.getOrCreateViewInstance(id)); // 重新注册后升级回来
});

test('addRibbonAction: list, duplicate throws, remover works, scoped ribbon change', () => {
  const { ws } = makeWs();
  const changes = [];
  ws.on('layout-change', (c) => changes.push(c.parts));
  const remove = ws.addRibbonAction({ id: 'a1', title: 'T', icon: null, onClick: () => {} });
  assert.deepEqual(changes.at(-1), ['ribbon']);
  assert.equal(ws.getRibbonActions().length, 1);
  assert.throws(() => ws.addRibbonAction({ id: 'a1', title: 'T2', icon: null, onClick: () => {} }));
  remove();
  assert.equal(ws.getRibbonActions().length, 0);
  assert.deepEqual(changes.at(-1), ['ribbon']);
  remove(); // 再次调用无副作用
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test test/workspace.test.ts` — 2 new FAIL.

- [ ] **Step 3: Implement in `src/workspace/workspace.ts`**

1. Add `import type { IconNode } from 'lucide';` at the top.
2. After the `CreateLeafTarget` type, add:

```ts
export interface RibbonAction {
  id: string;
  title: string;
  icon: IconNode;
  onClick: () => void;
}
```

3. Add a field to `Workspace`: `private ribbonActions: RibbonAction[] = [];`
4. Right after `registerView`, add:

```ts
  /** 注销视图类型：销毁该类型的所有实例，对应 leaf 退回占位；未注册则静默 */
  unregisterView(type: string): void {
    if (!this.factories.delete(type)) return;
    for (const leafId of [...this.instances.keys()]) {
      if (this.getLeaf(leafId)?.view.type === type) this.destroyInstance(leafId);
    }
    this.commit(false);
  }

  /** 添加 ribbon 动作；返回移除函数。重复 id 抛错 */
  addRibbonAction(action: RibbonAction): () => void {
    if (this.ribbonActions.some((a) => a.id === action.id)) {
      throw new Error(`Ribbon action "${action.id}" already exists`);
    }
    this.ribbonActions.push(action);
    this.commit(false, ['ribbon']);
    return () => {
      const index = this.ribbonActions.indexOf(action);
      if (index === -1) return;
      this.ribbonActions.splice(index, 1);
      this.commit(false, ['ribbon']);
    };
  }

  getRibbonActions(): readonly RibbonAction[] {
    return this.ribbonActions;
  }
```

- [ ] **Step 4: Render registered actions in `src/workspace/views.ts`**

Replace the body of `renderRibbon` so built-ins and registered actions render uniformly (the built-in items' `iconNode` key is renamed to `icon` to match `RibbonAction`):

```ts
function renderRibbon(ws: Workspace, root: HTMLElement, switcher: SwitcherHandle): void {
  root.innerHTML = '';
  const hidden = ws.getRibbonHiddenItems();
  const leftCollapsed = ws.getRegionState('left').collapsed;
  const builtins = [
    {
      id: 'toggle-left-sidebar',
      icon: leftCollapsed ? PanelLeftOpen : PanelLeftClose,
      title: '折叠/展开左侧栏',
      onClick: () => ws.toggleSidebar('left'),
    },
    { id: 'workspaces', icon: Layers, title: '工作区', onClick: () => switcher.toggle() },
  ];
  for (const item of [...builtins, ...ws.getRibbonActions()]) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'workspace-ribbon__icon';
    btn.title = item.title;
    btn.appendChild(icon(item.icon));
    btn.hidden = Boolean(hidden[item.id]);
    btn.addEventListener('click', item.onClick);
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      ws.setRibbonItemHidden(item.id, true);
    });
    if (item.id === 'workspaces') btn.setAttribute('data-workspace-switcher-toggle', '');
    root.appendChild(btn);
  }
}
```

(`RibbonAction` needs no import here — the merged array is structurally typed.)

- [ ] **Step 5: Verify + commit**

Run: `npm test && npx tsc --noEmit` — all pass, clean.

```bash
git add src/workspace/workspace.ts src/workspace/views.ts test/workspace.test.ts
git commit -m "workspace: add unregisterView and ribbon actions API"
```

---

### Task 2: App context + main.ts refactor

**Files:**
- Create: `src/app.ts`
- Create: `test/app.test.ts`
- Modify: `src/main.ts`

**Interfaces:**
- Produces: `export type AppEvents = { 'vault-changed': (vault: Vault | null) => void }`; `export class App extends Events<AppEvents>` with `constructor(workspace: Workspace)`, `readonly workspace`, `getVault(): Vault | null`, `setVault(vault: Vault): void`, `openFile(path: string): void`, `openViewTab(type: string, title: string): void`. Tasks 3–4 consume.

- [ ] **Step 1: Write the failing tests**

Create `test/app.test.ts`:

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Workspace } from '../src/workspace/workspace.ts';
import { App } from '../src/app.ts';
import { MemoryVault } from '../src/vault/vault.ts';

class MemoryStorage {
  store = new Map();
  getItem(key) { return this.store.has(key) ? this.store.get(key) : null; }
  setItem(key, value) { this.store.set(key, value); }
}

function makeApp() {
  const ws = new Workspace(new MemoryStorage());
  return { ws, app: new App(ws) };
}

function markdownPaths(ws) {
  return ws
    .listLeaves()
    .filter((l) => l.view.type === 'markdown')
    .map((l) => l.view.state?.path);
}

test('setVault stores the vault and triggers vault-changed', () => {
  const { app } = makeApp();
  const got = [];
  app.on('vault-changed', (v) => got.push(v));
  const vault = new MemoryVault();
  app.setVault(vault);
  assert.equal(app.getVault(), vault);
  assert.deepEqual(got, [vault]);
});

test('openFile dedupes; openViewTab dedupes', () => {
  const { ws, app } = makeApp();
  app.openFile('a.md');
  app.openFile('a.md');
  assert.deepEqual(markdownPaths(ws), ['a.md']);
  app.openViewTab('settings', '设置');
  app.openViewTab('settings', '设置');
  assert.equal(ws.listLeaves().filter((l) => l.view.type === 'settings').length, 1);
});

test('renaming an open file moves its leaf; deleting closes it', async () => {
  const { ws, app } = makeApp();
  const vault = new MemoryVault({ 'a.md': 'A', 'b.md': 'B' });
  app.setVault(vault);
  app.openFile('a.md');
  await vault.rename('a.md', 'c.md');
  assert.deepEqual(markdownPaths(ws), ['c.md']);
  app.openFile('b.md');
  await vault.remove('b.md');
  assert.deepEqual(markdownPaths(ws), ['c.md']);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test test/app.test.ts` — FAIL (module not found).

- [ ] **Step 3: Implement `src/app.ts`**

```ts
import { Events, Component } from './events.ts';
import type { Vault } from './vault/vault.ts';
import { basename } from './vault/vault.ts';
import type { Workspace } from './workspace/workspace.ts';

export type AppEvents = {
  'vault-changed': (vault: Vault | null) => void;
};

// 应用上下文：把 workspace、vault 与应用级动作捆给视图与插件。
export class App extends Events<AppEvents> {
  readonly workspace: Workspace;
  private vault: Vault | null = null;
  private vaultSubs = new Component();

  constructor(workspace: Workspace) {
    super();
    this.workspace = workspace;
  }

  getVault(): Vault | null {
    return this.vault;
  }

  setVault(vault: Vault): void {
    this.vault = vault;
    this.bindLeafCoordination(vault);
    this.trigger('vault-changed', vault);
  }

  // 已打开 leaf 与文件事件的协调（重命名跟随、删除关闭），换库时重绑
  private bindLeafCoordination(vault: Vault): void {
    this.vaultSubs.unload();
    this.vaultSubs.register(
      vault.on('rename', (oldPath, newPath) => {
        const open = this.findMarkdownLeaf(oldPath);
        if (!open) return;
        // 先建新 leaf 再关旧的：旧的若是主区最后一个 tab，先关会 no-op 留下脏 tab
        this.workspace.createLeaf({ type: 'markdown', title: basename(newPath), state: { path: newPath } });
        this.workspace.closeLeaf(open.id);
      }),
    );
    this.vaultSubs.register(
      vault.on('delete', (path) => {
        const open = this.findMarkdownLeaf(path);
        if (open) this.workspace.closeLeaf(open.id); // 事件在删除之后：编辑器 stat 守卫让冲刷安全落空
      }),
    );
  }

  private findMarkdownLeaf(path: string) {
    return this.workspace
      .listLeaves()
      .find(
        (l) =>
          l.view.type === 'markdown' &&
          (l.view.state as { path?: string } | null)?.path === path,
      );
  }

  /** 已打开则激活，否则在主区新建 markdown leaf */
  openFile(path: string): void {
    const existing = this.findMarkdownLeaf(path);
    if (existing) {
      this.workspace.setActiveLeaf(existing.id);
      return;
    }
    this.workspace.createLeaf({ type: 'markdown', title: basename(path), state: { path } });
  }

  /** 单例视图 tab 的去重打开（设置页等） */
  openViewTab(type: string, title: string): void {
    const existing = this.workspace.listLeaves().find((l) => l.view.type === type);
    if (existing) {
      this.workspace.setActiveLeaf(existing.id);
      return;
    }
    this.workspace.createLeaf({ type, title, state: null });
  }
}
```

- [ ] **Step 4: Refactor `src/main.ts` onto App**

Replace the vault-assembly section (everything from `let vault: Vault | null = null` through the `findMarkdownLeaf`/`openFile` functions and the `Component` import) with:

```ts
import { App } from './app.ts'
```

(at the imports; remove the now-unused `Component` import and `basename` import if unused) and:

```ts
const app = new App(ws)

const useMemoryVault =
  new URLSearchParams(location.search).get('vault') === 'memory'
if (useMemoryVault) {
  app.setVault(
    new MemoryVault({
      'welcome.md': '# 欢迎\n\n这是内存 vault，用于无头验证。',
      'notes/a.md': '# A\n\n第一篇笔记。',
      'notes/b.md': '# B',
      'notes/sub/deep.md': '深层文件',
    }),
  )
}
```

Then update the two view contexts and the tail:

- editor ctx: `getVault: () => app.getVault()`, `onVaultChanged: (cb) => void app.on('vault-changed', cb)` (workspace stays `ws`).
- fileTree ctx: same two changes, `openFile: (p) => app.openFile(p)`; in `openStoredVault`/`openNewVault` replace `setVault(v)` with `app.setVault(v)`.
- Silent reopen tail: `if (v) app.setVault(v)`.
- Delete `bindVaultForLeaves`, `appVaultSubs`, `vaultListeners`, and the old `setVault`/`findMarkdownLeaf`/`openFile` functions.

- [ ] **Step 5: Verify + commit**

Run: `npm test && npx tsc --noEmit` — all pass, clean.

```bash
git add src/app.ts test/app.test.ts src/main.ts
git commit -m "app: add App context (vault management, leaf coordination, open helpers)"
```

---

### Task 3: Plugin base + PluginManager

**Files:**
- Create: `src/plugins.ts`
- Create: `test/plugins.test.ts`

**Interfaces:**
- Consumes: `App` (Task 2), `Component`/`Events`, `Workspace` APIs (Task 1), `StorageLike`.
- Produces: `PLUGINS_STORAGE_KEY = 'cnote:plugins'`; `abstract class Plugin extends Component { readonly app; onload(); onunload?(); protected registerView(type, factory); protected addRibbonIcon(action) }`; `interface PluginDefinition { id; name; description; create(app): Plugin }`; `class PluginManager extends Events<{ change: () => void }>` with `list()`, `isEnabled(id)`, `enable(id): Promise<void>`, `disable(id)`, `loadInitial(): Promise<void>`. Task 4 consumes.

- [ ] **Step 1: Write the failing tests**

Create `test/plugins.test.ts`:

```ts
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
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test test/plugins.test.ts` — FAIL (module not found).

- [ ] **Step 3: Implement `src/plugins.ts`**

```ts
import { Events, Component } from './events.ts';
import type { App } from './app.ts';
import type { StorageLike, ViewFactory, RibbonAction } from './workspace/workspace.ts';

export const PLUGINS_STORAGE_KEY = 'cnote:plugins';

// 插件基类：一切注册（视图/事件/ribbon）都挂在 Component 上，禁用时统一清理。
export abstract class Plugin extends Component {
  readonly app: App;

  constructor(app: App) {
    super();
    this.app = app;
  }

  abstract onload(): void | Promise<void>;
  onunload?(): void;

  /** 注册视图；插件卸载时自动注销（对应 leaf 退回占位） */
  protected registerView(type: string, factory: ViewFactory): void {
    this.app.workspace.registerView(type, factory);
    this.register(() => this.app.workspace.unregisterView(type));
  }

  /** 添加 ribbon 图标；插件卸载时自动移除 */
  protected addRibbonIcon(action: RibbonAction): void {
    this.register(this.app.workspace.addRibbonAction(action));
  }
}

export interface PluginDefinition {
  id: string;
  name: string;
  description: string;
  create(app: App): Plugin;
}

export class PluginManager extends Events<{ change: () => void }> {
  private app: App;
  private storage: StorageLike;
  private definitions: PluginDefinition[];
  private active = new Map<string, Plugin>();
  private stored: Record<string, boolean>;

  constructor(app: App, storage: StorageLike, definitions: PluginDefinition[]) {
    super();
    this.app = app;
    this.storage = storage;
    this.definitions = definitions;
    this.stored = this.loadStored();
  }

  private loadStored(): Record<string, boolean> {
    try {
      const raw = this.storage.getItem(PLUGINS_STORAGE_KEY);
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  }

  private persist(id: string, enabled: boolean): void {
    this.stored[id] = enabled;
    try {
      this.storage.setItem(PLUGINS_STORAGE_KEY, JSON.stringify(this.stored));
    } catch {
      // 忽略写入失败
    }
  }

  list(): Array<{ definition: PluginDefinition; enabled: boolean }> {
    return this.definitions.map((definition) => ({
      definition,
      enabled: this.isEnabled(definition.id),
    }));
  }

  isEnabled(id: string): boolean {
    return this.active.has(id);
  }

  /** 启动时调用：未存储过的插件默认启用 */
  async loadInitial(): Promise<void> {
    for (const definition of this.definitions) {
      if (this.stored[definition.id] ?? true) await this.enable(definition.id);
    }
  }

  async enable(id: string): Promise<void> {
    if (this.active.has(id)) return;
    const definition = this.definitions.find((d) => d.id === id);
    if (!definition) throw new Error(`未知插件: "${id}"`);
    const plugin = definition.create(this.app);
    try {
      await plugin.onload();
    } catch (err) {
      plugin.unload(); // 回滚 onload 中已注册的部分
      this.persist(id, false);
      console.error(`插件 "${id}" 启用失败:`, err);
      this.trigger('change');
      return;
    }
    this.active.set(id, plugin);
    this.persist(id, true);
    this.trigger('change');
  }

  disable(id: string): void {
    const plugin = this.active.get(id);
    if (!plugin) return;
    plugin.onunload?.();
    plugin.unload();
    this.active.delete(id);
    this.persist(id, false);
    this.trigger('change');
  }
}
```

- [ ] **Step 4: Verify + commit**

Run: `npm test && npx tsc --noEmit` — all pass ("boom" 的 console.error 属预期 stderr 输出), clean.

```bash
git add src/plugins.ts test/plugins.test.ts
git commit -m "plugins: add Plugin base class and PluginManager with persistence"
```

---

### Task 4: Settings view + recent-files demo plugin + wiring

**Files:**
- Create: `src/views/settings.ts`
- Create: `src/plugins/recentFiles.ts`
- Modify: `src/views/views.css`
- Modify: `src/main.ts`

**Interfaces:**
- Produces: `createSettingsView(manager: PluginManager): ViewFactory` (view type `'settings'`); `recentFilesPlugin: PluginDefinition` (view type `'recent-files'`).

- [ ] **Step 1: Implement `src/views/settings.ts`**

```ts
import type { ViewFactory } from '../workspace/workspace.ts';
import type { PluginManager } from '../plugins.ts';
import { Component } from '../events.ts';

// 设置视图（core）：目前只有插件启停列表。
export function createSettingsView(manager: PluginManager): ViewFactory {
  return () => {
    const el = document.createElement('div');
    el.className = 'settings-view';
    const subs = new Component();

    function render(): void {
      el.innerHTML = '';
      const heading = document.createElement('h3');
      heading.className = 'settings-view__heading';
      heading.textContent = '插件';
      el.appendChild(heading);
      for (const { definition, enabled } of manager.list()) {
        const row = document.createElement('div');
        row.className = 'settings-view__row';
        const info = document.createElement('div');
        const name = document.createElement('div');
        name.className = 'settings-view__name';
        name.textContent = definition.name;
        const desc = document.createElement('div');
        desc.className = 'settings-view__desc';
        desc.textContent = definition.description;
        info.append(name, desc);
        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.checked = enabled;
        toggle.addEventListener('change', () => {
          if (toggle.checked) void manager.enable(definition.id);
          else manager.disable(definition.id);
        });
        row.append(info, toggle);
        el.appendChild(row);
      }
    }

    subs.register(manager.on('change', render));
    render();

    return {
      el,
      destroy() {
        subs.unload();
      },
    };
  };
}
```

- [ ] **Step 2: Implement `src/plugins/recentFiles.ts`**

```ts
import { Plugin } from '../plugins.ts';
import type { PluginDefinition } from '../plugins.ts';
import type { App } from '../app.ts';

const MAX_RECENT = 20;

// 演示插件：记录本次会话打开过的 Markdown 文件（不持久化）。
class RecentFilesPlugin extends Plugin {
  private paths: string[] = [];
  private renderers = new Set<() => void>();

  onload(): void {
    this.registerView('recent-files', () => {
      const el = document.createElement('div');
      el.className = 'recent-files';
      const renderList = () => {
        el.innerHTML = '';
        if (this.paths.length === 0) {
          el.textContent = '还没有打开过文件';
          el.classList.add('recent-files--empty');
          return;
        }
        el.classList.remove('recent-files--empty');
        for (const path of this.paths) {
          const row = document.createElement('div');
          row.className = 'recent-files__row';
          row.textContent = path;
          row.title = path;
          row.addEventListener('click', () => this.app.openFile(path));
          el.appendChild(row);
        }
      };
      this.renderers.add(renderList);
      renderList();
      return {
        el,
        destroy: () => {
          this.renderers.delete(renderList);
        },
      };
    });

    this.register(
      this.app.workspace.on('active-leaf-change', (leafId) => {
        const leaf = this.app.workspace.getLeaf(leafId);
        if (!leaf || leaf.view.type !== 'markdown') return;
        const path = (leaf.view.state as { path?: string } | null)?.path;
        if (!path) return;
        this.paths = [path, ...this.paths.filter((p) => p !== path)].slice(0, MAX_RECENT);
        for (const render of this.renderers) render();
      }),
    );

    // 右侧栏没有本视图的 leaf 时补一个
    const ws = this.app.workspace;
    if (!ws.listLeaves().some((l) => l.view.type === 'recent-files')) {
      ws.createLeaf({ type: 'recent-files', title: '最近文件' }, { region: 'right' });
    }
  }
}

export const recentFilesPlugin: PluginDefinition = {
  id: 'recent-files',
  name: '最近文件',
  description: '记录本次会话打开过的 Markdown 文件，点击可重新打开。',
  create: (app: App) => new RecentFilesPlugin(app),
};
```

- [ ] **Step 3: Append styles to `src/views/views.css`**

```css
.settings-view {
  height: 100%;
  overflow: auto;
  padding: 8px 16px;
}

.settings-view__heading {
  margin: 8px 0;
  font-size: 14px;
  color: #dcddde;
}

.settings-view__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 0;
  border-bottom: 1px solid #2c2c2c;
}

.settings-view__name {
  color: #dcddde;
  font-size: 13px;
}

.settings-view__desc {
  color: #8a8a8a;
  font-size: 12px;
  margin-top: 2px;
}

.recent-files {
  height: 100%;
  overflow: auto;
  padding: 4px 0;
  font-size: 13px;
}

.recent-files--empty {
  padding: 16px;
  color: #8a8a8a;
}

.recent-files__row {
  padding: 3px 12px;
  cursor: pointer;
  color: #dcddde;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.recent-files__row:hover {
  background: #2c2c2c;
}
```

- [ ] **Step 4: Wire into `src/main.ts`**

Add imports:

```ts
import { PluginManager } from './plugins.ts'
import { recentFilesPlugin } from './plugins/recentFiles.ts'
import { createSettingsView } from './views/settings.ts'
import { Settings } from 'lucide'
```

After the two existing `registerView` calls, add:

```ts
// ---- 插件宿主 ----

const pluginManager = new PluginManager(app, window.localStorage, [recentFilesPlugin])
ws.registerView('settings', createSettingsView(pluginManager))
ws.addRibbonAction({
  id: 'settings',
  title: '设置',
  icon: Settings,
  onClick: () => app.openViewTab('settings', '设置'),
})
void pluginManager.loadInitial()
```

- [ ] **Step 5: Automated checks + commit**

Run: `npm test && npx tsc --noEmit && npm run build && rm -rf dist` — all pass / clean / builds.

```bash
git add src/views/settings.ts src/plugins/recentFiles.ts src/views/views.css src/main.ts
git commit -m "add settings view and recent-files demo plugin"
```

- [ ] **Step 6: Manual browser verification (user-driven)**

- Ribbon shows the gear icon; clicking opens a single 设置 tab (re-click activates, no duplicates).
- 设置 lists 最近文件 with its description, checkbox checked (default enabled).
- Right sidebar has a 最近文件 tab; opening markdown files fills the list (most-recent first, deduped); clicking an entry re-activates/opens the file.
- Unchecking 最近文件 in 设置: the recent-files leaf falls back to the placeholder text, and opening files no longer updates anything (subscriptions cleaned). Re-checking upgrades the leaf back and tracking resumes.
- Reload after disabling: the plugin stays disabled (`cnote:plugins` persisted); re-enable works.
