# Plugin System Design (App context, Plugin base, manager + settings UI)

Date: 2026-07-09

Builds on the events infrastructure
(`2026-07-09-events-infrastructure-design.md`). Plugins are classes that
extend `Component`: everything they register — views, events, ribbon
actions — is disposed automatically on unload, Obsidian-style.

## Scope

- **`App` context** (`src/app.ts`): bundles `workspace`, vault access
  (`getVault` / `setVault` / `'vault-changed'` event), and app-level
  actions (`openFile(path)` with open-tab dedupe). Absorbs `main.ts`'s
  ad-hoc `vaultListeners` set and the rename/delete leaf coordination.
- **Container additions** (`src/workspace/workspace.ts` + views):
  - `unregisterView(type)`: removes the factory, destroys live view
    instances of that type, re-renders — affected leaves fall back to
    the placeholder (correct "plugin disabled" presentation) and upgrade
    again on re-registration.
  - Ribbon actions API: `addRibbonAction({ id, title, icon, onClick }):
    () => void` (returns a remover). The ribbon renders built-ins plus
    registered actions in registration order; right-click-hide
    (`hiddenItems`) applies uniformly. `icon` is a lucide `IconNode`.
- **Plugin base class** (`src/plugins.ts`):
  `abstract class Plugin extends Component` with `app` field,
  `abstract onload(): void | Promise<void>`, optional `onunload()`, and
  auto-cleanup helpers `registerView(type, factory)` and
  `addRibbonIcon(action)`.
- **`PluginManager`** (`src/plugins.ts`): takes an `App`, a
  `StorageLike`, and a list of **plugin classes** (`PluginClass` — a
  `Plugin` subclass constructor carrying `static manifest:
  PluginManifest { id, name, description }`). The class is the
  registration unit; the manager instantiates via `new Cls(app)`. An
  explicit list is still required because a bundled browser app has no
  runtime module scan — an unimported class is tree-shaken away.
  `enable(id)` instantiates + `onload`s; `disable(id)` calls
  `onunload?()` then `unload()`. Enabled state persists under
  `cnote:plugins` (`Record<string, boolean>`, default **enabled**).
  `loadInitial()` enables everything not explicitly disabled. Extends
  `Events<{ change: () => void }>` so UI can re-render.
- **Settings modal** (`src/views/settings.ts` + `src/views/modal.ts`,
  core): lists plugins with name/description and an enable/disable
  checkbox wired to the manager; subscribes to `change`. Rendered as a
  dismissible modal (not a workspace leaf — settings state is never
  persisted to the workspace), mounted as the last child of the app root
  element so it is unobstructed; closes on backdrop click or Esc. Opened
  via a ribbon action (lucide `Settings` icon). `Modal` is a small
  reusable overlay helper (`open`/`close`/`onClose`).
- **Demo plugin** (`src/plugins/recentFiles.ts`): "最近文件" —
  registers view type `'recent-files'`, subscribes
  `workspace.on('active-leaf-change')` to record opened markdown paths
  (deduped, max 20, session-only), renders a clickable list
  (`app.openFile`), bootstraps its leaf into the right region if
  missing. Disabling it demonstrates the full teardown: subscriptions
  gone, view unregistered, existing leaf shows the placeholder.

**Core plugins.** The markdown editor and file explorer are themselves
`Plugin` subclasses (`MarkdownEditorPlugin`, `FileExplorerPlugin`) that
self-register their views in `onload()` from `this.app`, loaded as
**core** plugins: always on, hidden from the settings list, not
user-disableable (disabling the only editor would strand `.md` files).
This removes the hand-assembled `registerView` wiring from `main.ts` —
every view now registers itself in its own class. The FSA picker /
stored-handle entry lives in `FileExplorerPlugin` (only its tree UI
needs it), keeping `App` backend-agnostic.

Out of scope: dynamic loading of third-party code (manifest /
`import()` / marketplace), plugin settings pages beyond the
enable/disable list, plugin-to-plugin APIs, surfacing core plugins as
toggleable in settings.

## Key interfaces

```ts
// src/app.ts
export type AppEvents = { 'vault-changed': (vault: Vault | null) => void };
export class App extends Events<AppEvents> {
  readonly workspace: Workspace;
  constructor(workspace: Workspace);
  getVault(): Vault | null;
  setVault(vault: Vault): void;    // 绑定 rename/delete 的 leaf 协调，触发 'vault-changed'
  openFile(path: string): void;    // 已打开则激活，否则主区新建 markdown leaf
  openViewTab(type: string, title: string): void; // 设置页等单例视图 tab 的去重打开
}

// src/plugins.ts
export interface PluginManifest {
  id: string;
  name: string;
  description: string;
}

export abstract class Plugin extends Component {
  readonly app: App;
  constructor(app: App);
  abstract onload(): void | Promise<void>;
  onunload?(): void;
  protected registerView(type: string, factory: ViewFactory): void;    // 卸载时自动 unregister
  protected addRibbonIcon(action: RibbonAction): void;                 // 卸载时自动移除
}

// 插件类即注册单元：Plugin 子类构造函数 + 静态 manifest
export interface PluginClass {
  readonly manifest: PluginManifest;
  new (app: App): Plugin;
}

export class PluginManager extends Events<{ change: () => void }> {
  // corePlugins 始终加载、不进设置列表、不可禁用；plugins 用户可启停
  constructor(app: App, storage: StorageLike, plugins: PluginClass[], corePlugins?: PluginClass[]);
  list(): Array<{ manifest: PluginManifest; enabled: boolean }>; // 仅可选插件
  isEnabled(id: string): boolean;
  enable(id: string): Promise<void>;   // 幂等；onload 抛错时回滚为禁用并记录 console.error
  disable(id: string): void;           // 幂等
  loadInitial(): Promise<void>;        // 核心无条件；可选按存储（默认启用）
}

// workspace.ts 新增
export interface RibbonAction {
  id: string;
  title: string;
  icon: IconNode;          // lucide 图标数据
  onClick: () => void;
}
// Workspace: unregisterView(type): void（未注册则静默）
//            addRibbonAction(action): () => void（重复 id 抛错；变更触发 ['ribbon'] 重渲染）
```

`PLUGINS_STORAGE_KEY = 'cnote:plugins'`。

## Behavior details

- `unregisterView`: silently no-ops for unknown types (idempotent
  unload paths). Destroys instances by scanning the instance map
  against each leaf's `view.type`.
- Ribbon built-ins (左折叠、工作区) stay hardcoded in views; registered
  actions render after them. `addRibbonAction` returns a remover;
  duplicate ids throw. Both add and remove commit a non-persisting
  `['ribbon']` layout change.
- Manager default state: a plugin absent from storage is **enabled**
  (`stored[id] ?? true`). `enable`/`disable` persist immediately and
  trigger `change`.
- The settings ribbon action and settings view are **core** (not a
  plugin — disabling settings from inside settings would strand the
  user).
- `App.openViewTab(type, title)`: if a leaf of `type` exists anywhere,
  activate it; else `createLeaf({ type, title }, undefined)` (main
  region). `openFile` keeps its current semantics (moved from main.ts).

## Testing (`node --test`; DOM-free)

- `test/workspace.test.ts`: `unregisterView` destroys instances +
  placeholder fallback via `getOrCreateViewInstance` returning null +
  re-register upgrades again; `addRibbonAction` remover/duplicate-throw
  and `['ribbon']` change parts.
- `test/app.test.ts`: `setVault` triggers `'vault-changed'`; rename of
  an open file moves its leaf (new path leaf exists, old gone); delete
  closes the leaf; `openFile` dedupes; `openViewTab` dedupes.
- `test/plugins.test.ts`: manager default-enabled, persistence
  round-trip, enable/disable idempotence, disable runs `onunload` then
  Component cleanup (spy on unsubscribes + view unregistered), `onload`
  failure rolls back to disabled.
- Settings view + recent-files plugin verified manually in the browser
  (standing no-headless-E2E instruction).
