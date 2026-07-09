# Vault-backed Config (`.cnote/`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move app config out of `localStorage` into a hidden `.cnote/` folder in the vault, split across per-concern JSON files; make the app vault-first (a gate → `bootApp` reads config from the vault); give plugins persistent data; hide dotfiles from the tree.

**Architecture:** `VaultConfigStore implements StorageLike` preloads `.cnote/*.json` into a sync snapshot and debounce-flushes writes back, so `Workspace`/`PluginManager` keep their synchronous `StorageLike` contract. Plugin data (`.cnote/plugins/<id>/data.json`) flows through `App` → config store. `main.ts` owns a `bootApp`/`openVault` seam behind a folder-picker gate.

**Tech Stack:** no new deps. `node --test` for the config store + plugin data; gate/boot/switch/persistence verified manually (standing no-headless-E2E instruction).

Reference spec: `docs/superpowers/specs/2026-07-09-vault-config-design.md`

## Global Constraints

- Config lives under `.cnote/` (default dir). Key rule: `cnote:<name>` → `.cnote/<name>.json`. Files hold pretty (2-space) JSON.
- `Workspace` and `PluginManager` keep consuming `StorageLike` unchanged (except the plugins storage key value → `cnote:community-plugins`).
- Writes are debounced (~300 ms) per file; `flush()` forces pending writes (used before a vault switch).
- Old `localStorage` config (`cnote:workspace`, `cnote:plugins`) is abandoned, not migrated.
- `erasableSyntaxOnly`: no param-properties/enums/namespaces; imports use `.ts`.
- Current file layout (reorganized): manager/base at `src/plugins/plugins.ts`; core plugins at `src/plugins/core/editor/markdownEditor.ts` and `src/plugins/core/file-explorer/{fileExplorer,fileTree}.ts`; `src/plugins/recent-files/recentFiles.ts`.

---

### Task 1: `VaultConfigStore` (`src/vault/config.ts`)

**Files:**
- Create: `src/vault/config.ts`
- Create: `test/config.test.ts`

**Interfaces:**
- Consumes: `Vault`, `StorageLike` (from `workspace.ts`), path helpers.
- Produces: `interface PluginDataStore { readPluginData(id: string): Promise<unknown | null>; writePluginData(id: string, data: unknown): Promise<void> }`; `class VaultConfigStore implements StorageLike, PluginDataStore` with `constructor(vault: Vault, dir?: string)`, `load(): Promise<void>`, `getItem`, `setItem`, `flush(): Promise<void>`, `readPluginData`, `writePluginData`, `ensureBaseDirs(): Promise<void>`, and a default-appearance seeder `ensureDefaults(): Promise<void>`. Tasks 2 & 4 consume.

- [ ] **Step 1: Write the failing tests**

Create `test/config.test.ts`:

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryVault } from '../src/vault/vault.ts';
import { VaultConfigStore } from '../src/vault/config.ts';

test('load reads existing .cnote files into the snapshot; missing keys are null', async () => {
  const vault = new MemoryVault({ '.cnote/workspace.json': '{"a":1}' });
  const store = new VaultConfigStore(vault);
  await store.load();
  assert.equal(store.getItem('cnote:workspace'), '{"a":1}');
  assert.equal(store.getItem('cnote:community-plugins'), null);
  assert.equal(store.getItem('unrelated'), null);
});

test('setItem updates snapshot synchronously but only flush writes the vault (pretty JSON)', async () => {
  const vault = new MemoryVault();
  await vault.mkdir('.cnote');
  const store = new VaultConfigStore(vault);
  await store.load();
  store.setItem('cnote:workspace', '{"x":2}');
  assert.equal(store.getItem('cnote:workspace'), '{"x":2}');
  assert.equal(await vault.stat('.cnote/workspace.json'), null); // 尚未落盘
  await store.flush();
  assert.equal(await vault.read('.cnote/workspace.json'), '{\n  "x": 2\n}'); // 美化写入
});

test('ensureBaseDirs creates .cnote and .cnote/plugins; ensureDefaults seeds appearance once', async () => {
  const vault = new MemoryVault();
  const store = new VaultConfigStore(vault);
  await store.ensureBaseDirs();
  assert.equal((await vault.stat('.cnote')).kind, 'folder');
  assert.equal((await vault.stat('.cnote/plugins')).kind, 'folder');
  await store.ensureDefaults();
  assert.equal(JSON.parse(await vault.read('.cnote/appearance.json')).theme, 'dark');
  await vault.write('.cnote/appearance.json', '{"theme":"light"}');
  await store.ensureDefaults(); // 已存在则不覆盖
  assert.equal(JSON.parse(await vault.read('.cnote/appearance.json')).theme, 'light');
});

test('plugin data round-trips under .cnote/plugins/<id>/data.json, auto-creating dirs', async () => {
  const vault = new MemoryVault();
  await vault.mkdir('.cnote');
  await vault.mkdir('.cnote/plugins');
  const store = new VaultConfigStore(vault);
  assert.equal(await store.readPluginData('recent-files'), null);
  await store.writePluginData('recent-files', ['a.md', 'b.md']);
  assert.deepEqual(await store.readPluginData('recent-files'), ['a.md', 'b.md']);
  assert.deepEqual(JSON.parse(await vault.read('.cnote/plugins/recent-files/data.json')), ['a.md', 'b.md']);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test test/config.test.ts` — FAIL (module not found).

- [ ] **Step 3: Implement `src/vault/config.ts`**

```ts
import type { Vault } from './vault.ts';
import { splitPath } from './vault.ts';
import type { StorageLike } from '../workspace/workspace.ts';

export interface PluginDataStore {
  readPluginData(id: string): Promise<unknown | null>;
  writePluginData(id: string, data: unknown): Promise<void>;
}

// 预加载进内存快照的配置文件名（key 'cnote:<name>' ↔ '.cnote/<name>.json'）
const CONFIG_NAMES = ['workspace', 'appearance', 'community-plugins'];
const FLUSH_DELAY = 300;
const KEY_PREFIX = 'cnote:';

// .cnote 目录里逐级 mkdir（vault.write 要求父目录已存在）
async function ensureDir(vault: Vault, dir: string): Promise<void> {
  let cur = '';
  for (const seg of splitPath(dir)) {
    cur = cur === '' ? seg : `${cur}/${seg}`;
    if (!(await vault.stat(cur))) await vault.mkdir(cur);
  }
}

function prettyOrRaw(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

// 把配置读进内存快照，同步供 StorageLike 消费，写入防抖异步刷回 .cnote/*.json。
export class VaultConfigStore implements StorageLike, PluginDataStore {
  private vault: Vault;
  private dir: string;
  private snapshot = new Map<string, string>(); // name(不含 .json) -> 原始 JSON 串
  private dirty = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(vault: Vault, dir = '.cnote') {
    this.vault = vault;
    this.dir = dir;
  }

  private nameFor(key: string): string | null {
    return key.startsWith(KEY_PREFIX) ? key.slice(KEY_PREFIX.length) : null;
  }

  async ensureBaseDirs(): Promise<void> {
    await ensureDir(this.vault, this.dir);
    await ensureDir(this.vault, `${this.dir}/plugins`);
  }

  async ensureDefaults(): Promise<void> {
    const path = `${this.dir}/appearance.json`;
    if (!(await this.vault.stat(path))) {
      await this.vault.write(path, JSON.stringify({ theme: 'dark' }, null, 2));
    }
  }

  async load(): Promise<void> {
    for (const name of CONFIG_NAMES) {
      try {
        this.snapshot.set(name, await this.vault.read(`${this.dir}/${name}.json`));
      } catch {
        // 文件不存在：留空 → getItem 返回 null → 消费方用默认值
      }
    }
  }

  getItem(key: string): string | null {
    const name = this.nameFor(key);
    if (!name) return null;
    return this.snapshot.has(name) ? this.snapshot.get(name)! : null;
  }

  setItem(key: string, value: string): void {
    const name = this.nameFor(key);
    if (!name) return;
    this.snapshot.set(name, value);
    this.dirty.add(name);
    this.schedule();
  }

  private schedule(): void {
    if (this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, FLUSH_DELAY);
  }

  async flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const names = [...this.dirty];
    this.dirty.clear();
    for (const name of names) {
      await this.vault.write(`${this.dir}/${name}.json`, prettyOrRaw(this.snapshot.get(name) ?? ''));
    }
  }

  async readPluginData(id: string): Promise<unknown | null> {
    try {
      return JSON.parse(await this.vault.read(`${this.dir}/plugins/${id}/data.json`));
    } catch {
      return null;
    }
  }

  async writePluginData(id: string, data: unknown): Promise<void> {
    const dir = `${this.dir}/plugins/${id}`;
    await ensureDir(this.vault, dir);
    await this.vault.write(`${dir}/data.json`, JSON.stringify(data, null, 2));
  }
}
```

- [ ] **Step 4: Run to verify pass**

Run: `node --test test/config.test.ts` — 4 pass. `npx tsc --noEmit` clean.

- [ ] **Step 5: Commit**

```bash
git add src/vault/config.ts test/config.test.ts
git commit -m "vault: add VaultConfigStore (.cnote snapshot + debounced flush + plugin data)"
```

---

### Task 2: Plugin data API + App injection + manager teardown + key rename

**Files:**
- Modify: `src/plugins/plugins.ts`
- Modify: `src/app.ts`
- Modify: `test/plugins.test.ts`

**Interfaces:**
- Consumes: `PluginDataStore` (Task 1).
- Produces: `App` constructor `(workspace: Workspace, pluginData?: PluginDataStore | null)` + `readPluginData(id)` / `writePluginData(id, data)`; `Plugin` gains `readonly manifest` + protected `loadData<T>()` / `saveData(data)`; `PluginManager.disposeAll(): void`; `PLUGINS_STORAGE_KEY = 'cnote:community-plugins'`. Task 4 consumes.

- [ ] **Step 1: Append failing tests to `test/plugins.test.ts`**

(`App`, `Workspace`, `Plugin`, `PluginManager`, `PLUGINS_STORAGE_KEY`, `MemoryStorage`, `makeApp` are already imported/defined at the top of this test file.)

```ts
test('Plugin loadData/saveData round-trip through the app plugin-data store', async () => {
  const dataStore = {
    map: new Map(),
    async readPluginData(id) { return this.map.has(id) ? this.map.get(id) : null; },
    async writePluginData(id, data) { this.map.set(id, data); },
  };
  const ws = new Workspace(new MemoryStorage());
  const app = new App(ws, dataStore);
  let loaded = 'unset';
  class P extends Plugin {
    static manifest = { id: 'pd', name: 'PD', description: '' };
    async onload() {
      loaded = await this.loadData();
      await this.saveData([1, 2, 3]);
    }
  }
  const m = new PluginManager(app, new MemoryStorage(), [P]);
  await m.enable('pd');
  assert.equal(loaded, null);                         // 首次无数据
  assert.deepEqual(dataStore.map.get('pd'), [1, 2, 3]); // 写入到位
});

test('disposeAll unloads active plugins without touching persisted enabled-state', async () => {
  const { app } = makeApp();
  const storage = new MemoryStorage();
  let unloads = 0;
  class Core extends Plugin {
    static manifest = { id: 'c', name: 'C', description: '' };
    onload() {}
    onunload() { unloads += 1; }
  }
  const m = new PluginManager(app, storage, [], [Core]);
  await m.loadInitial();
  assert.equal(m.isEnabled('c'), true);
  m.disposeAll();
  assert.equal(unloads, 1);
  assert.equal(m.isEnabled('c'), false);
  assert.equal(storage.getItem(PLUGINS_STORAGE_KEY), null); // disposeAll 不写存储
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test test/plugins.test.ts` — new tests FAIL.

- [ ] **Step 3: Extend `Plugin` and `PluginManager` in `src/plugins/plugins.ts`**

Change the storage-key constant:

```ts
export const PLUGINS_STORAGE_KEY = 'cnote:community-plugins'
```

Replace the `Plugin` base class body with (adds `manifest` + data helpers):

```ts
export abstract class Plugin extends Component {
  readonly app: App
  readonly manifest: PluginManifest

  constructor(app: App) {
    super()
    this.app = app
    // 由子类静态 manifest 得到本插件元数据（new.target 是被实例化的具体子类）
    this.manifest = (new.target as unknown as PluginClass).manifest
  }

  abstract onload(): void | Promise<void>
  onunload?(): void

  /** 注册视图；插件卸载时自动注销（对应 leaf 退回占位） */
  protected registerView(type: string, factory: ViewFactory): void {
    this.app.workspace.registerView(type, factory)
    this.register(() => this.app.workspace.unregisterView(type))
  }

  /** 添加 ribbon 图标；插件卸载时自动移除 */
  protected addRibbonIcon(action: RibbonAction): void {
    this.register(this.app.workspace.addRibbonAction(action))
  }

  /** 读取本插件持久化数据（.cnote/plugins/<id>/data.json） */
  protected loadData<T = unknown>(): Promise<T | null> {
    return this.app.readPluginData(this.manifest.id) as Promise<T | null>
  }

  /** 写入本插件持久化数据 */
  protected saveData(data: unknown): Promise<void> {
    return this.app.writePluginData(this.manifest.id, data)
  }
}
```

Add `disposeAll` to `PluginManager` (right after `disable`):

```ts
  /** 卸载所有已激活插件（切库时用），不改动持久化的启停状态 */
  disposeAll(): void {
    for (const id of [...this.active.keys()]) {
      const plugin = this.active.get(id)!
      plugin.onunload?.()
      plugin.unload()
      this.active.delete(id)
    }
    this.trigger('change')
  }
```

- [ ] **Step 4: Extend `App` in `src/app.ts`**

Add the import and the plugin-data plumbing:

```ts
import type { PluginDataStore } from './vault/config.ts'
```

Change the class field/constructor and add two methods (keep everything else):

```ts
  readonly workspace: Workspace
  private vault: Vault | null = null
  private vaultSubs = new Component()
  private pluginData: PluginDataStore | null

  constructor(workspace: Workspace, pluginData: PluginDataStore | null = null) {
    super()
    this.workspace = workspace
    this.pluginData = pluginData
  }

  readPluginData(id: string): Promise<unknown | null> {
    return this.pluginData ? this.pluginData.readPluginData(id) : Promise.resolve(null)
  }

  writePluginData(id: string, data: unknown): Promise<void> {
    return this.pluginData ? this.pluginData.writePluginData(id, data) : Promise.resolve()
  }
```

- [ ] **Step 5: Run to verify pass**

Run: `npm test && npx tsc --noEmit` — all pass, clean. (The renamed `PLUGINS_STORAGE_KEY` value doesn't break existing tests: they reference the imported constant, not the literal.)

- [ ] **Step 6: Commit**

```bash
git add src/plugins/plugins.ts src/app.ts test/plugins.test.ts
git commit -m "plugins: add loadData/saveData + manager disposeAll; App plugin-data plumbing"
```

---

### Task 3: Hide dotfiles in the file tree

**Files:**
- Modify: `src/plugins/core/file-explorer/fileTree.ts`

**Interfaces:** no signature changes; the tree's listing just filters dotfiles.

- [ ] **Step 1: Filter dotfiles where the tree caches a directory listing**

In `fileTree.ts`, find `listDir` (the helper that does `children.set(dir, await vault.list(dir))`) and filter out dotfiles:

```ts
    async function listDir(dir: string): Promise<void> {
      const vault = ctx.getVault();
      if (!vault) return;
      const entries = await vault.list(dir);
      children.set(dir, entries.filter((e) => !e.name.startsWith('.')));
    }
```

(If the file lists in more than one place, apply the same `.filter((e) => !e.name.startsWith('.'))` at each `vault.list(...)` populating `children`. As of now it is only `listDir`.)

- [ ] **Step 2: Verify types + commit**

Run: `npx tsc --noEmit && npm test` — clean / pass.

```bash
git add src/plugins/core/file-explorer/fileTree.ts
git commit -m "file-explorer: hide dotfiles (incl. .cnote) from the tree"
```

---

### Task 4: Vault-first gate + bootApp + folder switch + recent-files persistence

**Files:**
- Create: `src/views/vaultGate.ts`
- Modify: `src/main.ts`
- Modify: `src/plugins/core/file-explorer/fileExplorer.ts`
- Modify: `src/plugins/recent-files/recentFiles.ts`

**Interfaces:**
- Consumes: `VaultConfigStore` (Task 1), plugin data API (Task 2).
- Produces: `renderVaultGate(root, onOpen)`; `main.ts` `bootApp`/`openVault` seam; `FileExplorerPlugin` gains an injected `openVault` in its file-tree context.

- [ ] **Step 1: Implement the gate `src/views/vaultGate.ts`**

```ts
import type { Vault } from '../vault/vault.ts'
import { openVaultViaPicker, getStoredVaultInfo, reopenStoredVault } from '../vault/fsAccess.ts'

// 启动门控：没有 vault 就没有工作区。提供“打开文件夹”，以及存在已存句柄时的“重新打开”。
export function renderVaultGate(root: HTMLElement, onOpen: (vault: Vault) => void): void {
  root.innerHTML = ''
  const gate = document.createElement('div')
  gate.className = 'vault-gate'
  const title = document.createElement('div')
  title.className = 'vault-gate__title'
  title.textContent = 'cnote'
  const hint = document.createElement('div')
  hint.className = 'vault-gate__hint'
  hint.textContent = '打开一个文件夹作为工作库'
  const pick = document.createElement('button')
  pick.type = 'button'
  pick.className = 'vault-gate__btn'
  pick.textContent = '打开文件夹'
  pick.addEventListener('click', () => {
    void openVaultViaPicker()
      .then((v) => onOpen(v))
      .catch(() => {}) // 用户取消
  })
  gate.append(title, hint, pick)

  void getStoredVaultInfo()
    .then((info) => {
      if (!info) return
      const reopen = document.createElement('button')
      reopen.type = 'button'
      reopen.className = 'vault-gate__btn'
      reopen.textContent = `重新打开 "${info.name}"`
      reopen.addEventListener('click', () => {
        void reopenStoredVault({ request: true })
          .then((v) => {
            if (v) onOpen(v)
          })
          .catch(() => {})
      })
      gate.insertBefore(reopen, pick)
    })
    .catch(() => {})

  root.appendChild(gate)
}
```

Add gate styles to `src/views/views.css`:

```css
.vault-gate {
  height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  background: #1e1e1e;
  color: #dcddde;
  font-family: system-ui, sans-serif;
}

.vault-gate__title { font-size: 28px; font-weight: 600; }
.vault-gate__hint { color: #8a8a8a; font-size: 13px; margin-bottom: 8px; }

.vault-gate__btn {
  border: none;
  background: #7f6df2;
  color: #fff;
  border-radius: 6px;
  padding: 8px 16px;
  cursor: pointer;
  font-size: 14px;
}
```

- [ ] **Step 2: Rewrite `src/main.ts` as gate → bootApp → openVault**

```ts
import './workspace/workspace.css'
import './views/views.css'
import { Settings } from 'lucide'
import { createWorkspace } from './workspace/workspace.ts'
import type { Vault } from './vault/vault.ts'
import { MemoryVault } from './vault/vault.ts'
import { reopenStoredVault } from './vault/fsAccess.ts'
import { VaultConfigStore } from './vault/config.ts'
import { App } from './app.ts'
import { PluginManager } from './plugins/plugins.ts'
import { MarkdownEditorPlugin } from './plugins/core/editor/markdownEditor.ts'
import { FileExplorerPlugin } from './plugins/core/file-explorer/fileExplorer.ts'
import { RecentFilesPlugin } from './plugins/recent-files/recentFiles.ts'
import { openSettingsModal } from './views/settings.ts'
import { renderVaultGate } from './views/vaultGate.ts'

const appRoot = document.querySelector<HTMLDivElement>('#app')!

interface RunningApp {
  config: VaultConfigStore
  manager: PluginManager
}
let running: RunningApp | null = null

// 打开/切换 vault：先冲刷并卸载旧的，再从新 vault 的 .cnote 引导整个应用
async function openVault(vault: Vault): Promise<void> {
  if (running) {
    await running.config.flush()
    running.manager.disposeAll()
    running = null
  }
  await bootApp(vault)
}

async function bootApp(vault: Vault): Promise<void> {
  const config = new VaultConfigStore(vault)
  await config.ensureBaseDirs()
  await config.ensureDefaults()
  await config.load()

  appRoot.innerHTML = ''
  const ws = createWorkspace(appRoot, config)
  ws.setStatusBar('left', 'cnote workspace')

  const app = new App(ws, config)
  app.setVault(vault)

  const manager = new PluginManager(
    app,
    config,
    [RecentFilesPlugin],
    [MarkdownEditorPlugin, FileExplorerPlugin],
  )
  ws.addRibbonAction({
    id: 'settings',
    title: '设置',
    icon: Settings,
    onClick: () => openSettingsModal(appRoot, manager),
  })
  // 文件浏览器切库时回到这里
  FileExplorerPlugin.setOpenVault((v) => void openVault(v))
  await manager.loadInitial()

  running = { config, manager }
}

// 启动：内存模式直接引导；否则先试静默重开，失败则显示门控
const useMemoryVault = new URLSearchParams(location.search).get('vault') === 'memory'
if (useMemoryVault) {
  void openVault(
    new MemoryVault({
      'welcome.md': '# 欢迎\n\n这是内存 vault。',
      'notes/a.md': '# A',
    }),
  )
} else {
  void reopenStoredVault()
    .then((v) => {
      if (v) return openVault(v)
      renderVaultGate(appRoot, (picked) => void openVault(picked))
    })
    .catch(() => renderVaultGate(appRoot, (picked) => void openVault(picked)))
}
```

- [ ] **Step 3: Let `FileExplorerPlugin` trigger a folder switch**

In `src/plugins/core/file-explorer/fileExplorer.ts`, add a static hook that `main.ts` sets, and route the tree's "打开其他文件夹" / picker through it instead of only `app.setVault`.

Add near the top of the class:

```ts
export class FileExplorerPlugin extends Plugin {
  static manifest = {
    id: 'file-explorer',
    name: '文件浏览器',
    description: '左侧栏文件树，支持惰性展开与文件增删改。',
  }

  // main.ts 注入的“切换 vault”回调（切库需要重建整个应用）
  private static openVault: (vault: Vault) => void = () => {}
  static setOpenVault(fn: (vault: Vault) => void): void {
    FileExplorerPlugin.openVault = fn
  }
```

(Add `import type { Vault } from '../../../vault/vault.ts'`.)

Then in the file-tree context passed to `createFileTreeView`, change `openNewVault` / `openStoredVault` so that on a successful pick they hand the new vault to the switch hook rather than `this.app.setVault` (a switch rebuilds everything, including this plugin):

```ts
        openStoredVault: async () => {
          const v = await reopenStoredVault({ request: true }).catch(() => null)
          if (v) FileExplorerPlugin.openVault(v)
          return v !== null
        },
        openNewVault: async () => {
          try {
            FileExplorerPlugin.openVault(await openVaultViaPicker())
            return true
          } catch {
            return false // 用户取消 picker
          }
        },
```

(The initial vault is already open by the time this plugin loads, so its empty-state picker path is only hit when switching folders — routing through `openVault` rebuilds cleanly.)

- [ ] **Step 4: Persist the recent-files list via plugin data**

In `src/plugins/recent-files/recentFiles.ts`, load on start and save on change. Change `onload` to async and load first:

```ts
  async onload(): Promise<void> {
    this.paths = (await this.loadData<string[]>()) ?? []

    this.registerView('recent-files', () => {
      // ... unchanged view factory ...
    })

    this.register(
      this.app.workspace.on('active-leaf-change', (leafId) => {
        const leaf = this.app.workspace.getLeaf(leafId)
        if (!leaf || leaf.view.type !== 'markdown') return
        const path = (leaf.view.state as { path?: string } | null)?.path
        if (!path) return
        this.paths = [path, ...this.paths.filter((p) => p !== path)].slice(0, MAX_RECENT)
        for (const render of this.renderers) render()
        void this.saveData(this.paths) // 持久化（config store 内部防抖）
      }),
    )

    // 右侧栏没有本视图的 leaf 时补一个
    const ws = this.app.workspace
    if (!ws.listLeaves().some((l) => l.view.type === 'recent-files')) {
      ws.createLeaf({ type: 'recent-files', title: '最近文件' }, { region: 'right' })
    }
  }
```

Note: `writePluginData` is not internally debounced in Task 1 (only `setItem`/config files are). Since active-leaf changes are infrequent (a click), writing per change is acceptable; leave as-is.

- [ ] **Step 5: Automated checks**

Run: `npm test && npx tsc --noEmit && npm run build && rm -rf dist` — all pass / clean / builds.

- [ ] **Step 6: Manual browser verification (user-driven)**

- Fresh load (no stored handle): the gate shows "打开文件夹". Pick a folder → workspace boots; a `.cnote/` folder appears on disk with `appearance.json` + (after any change) `workspace.json` / `community-plugins.json`; `.cnote` is **not** shown in the file tree.
- Reload: silent reopen boots straight into the workspace (no gate) if permission persisted; otherwise the gate offers "重新打开 <name>".
- Change layout / toggle a plugin in 设置 → reload → state restored from `.cnote` (not localStorage; confirm `localStorage` has no `cnote:*` keys).
- Open a few `.md` files, reload → 最近文件 list restored from `.cnote/plugins/recent-files/data.json`.
- File explorer "打开其他文件夹" → picks a different folder → whole app rebuilds from that vault's `.cnote` (old plugins unloaded, no console errors).
- `?vault=memory` still boots directly.

- [ ] **Step 7: Commit**

```bash
git add src/views/vaultGate.ts src/views/views.css src/main.ts \
        src/plugins/core/file-explorer/fileExplorer.ts src/plugins/recent-files/recentFiles.ts
git commit -m "vault-first: gate + bootApp reading config from .cnote; persist recent files"
```
