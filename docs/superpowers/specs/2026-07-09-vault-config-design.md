# Vault-backed Config (`.cnote/` hidden folder) Design

Date: 2026-07-09

Moves app config out of `localStorage` into a hidden `.cnote/` folder
inside the vault (Obsidian's `.obsidian` analogue), split across several
JSON files. The app becomes **vault-first**: no workspace until a vault
is open; config is read from `.cnote/` at boot and written back through
the vault.

## Scope

- **Vault-first gate**: launch shows a folder picker; the workspace,
  plugins, and all config only exist once a vault is open. Opening,
  reopening (granted stored handle), and switching folders re-run a
  single boot path.
- **`.cnote/` config store**: `VaultConfigStore implements StorageLike`
  — preloads `.cnote/*.json` into a sync snapshot at boot, serves the
  existing synchronous `StorageLike` reads, and debounce-flushes writes
  back to per-concern JSON files. `Workspace` and `PluginManager` keep
  consuming `StorageLike` — essentially unchanged.
- **Split config files**: `workspace.json`, `appearance.json`,
  `community-plugins.json`, and per-plugin `plugins/<id>/data.json`.
- **Plugin persistent data**: `Plugin.loadData()` / `saveData()` over
  `.cnote/plugins/<id>/data.json`; the recent-files demo plugin persists
  its list through it.
- **Hide dotfiles** (incl. `.cnote`) from the file tree.

Out of scope: a real theme system (`appearance.json` is a reserved slot
seeded with a default, no consumer); migrating existing `localStorage`
config into the vault (fresh start — old `cnote:workspace`/`cnote:plugins`
keys are simply abandoned); config schema versioning/migration;
multi-window.

## Startup / boot flow

`main.ts` no longer builds the workspace at import. Instead:

1. Render a **gate** into `#app` (`src/views/vaultGate.ts`): a "打开文件夹"
   button, plus "重新打开 <name>" when `getStoredVaultInfo()` reports a
   stored handle. `?vault=memory` skips the gate and boots a seeded
   `MemoryVault`. At load, attempt `reopenStoredVault()` (silent, granted
   handles only) — success boots directly.
2. `bootApp(vault)`:
   - Ensure `.cnote/` and `.cnote/plugins/` exist (`stat` then `mkdir`).
   - Seed `.cnote/appearance.json` with `{ "theme": "dark" }` if missing.
   - `const config = new VaultConfigStore(vault); await config.load();`
   - `const ws = createWorkspace(appRoot, config);`
   - `const app = new App(ws); app.setVault(vault);`
   - `const manager = new PluginManager(app, config, [RecentFilesPlugin],
     [MarkdownEditorPlugin, FileExplorerPlugin]);`
   - Settings ribbon action (unchanged); `await manager.loadInitial();`
   - Keep references so a later switch can tear down.
3. **Switching folders**: `main.ts` owns one module-level `openVault(vault)`
   that flushes the current config, unloads plugins, clears `#app`, and
   re-runs `bootApp(vault)` (on first launch it just runs `bootApp`).
   The gate calls it directly. `FileExplorerPlugin` receives it as an
   injected `openVault` callback in its context (mirroring today's
   `openNewVault`), so it triggers a switch without importing `main.ts`.
   No `App`-level boot machinery is added.

`bootApp` accepts a teardown of the previous run: it holds the current
`{ config, manager, ws }` in a module variable; `openVault` calls
`config.flush()` then `manager.disposeAll()` (unloads every active
plugin, reverting their view registrations) before clearing `#app` and
booting fresh.

## `src/vault/config.ts`

```ts
export class VaultConfigStore implements StorageLike {
  constructor(vault: Vault, dir?: string /* default '.cnote' */);
  /** 预读已知 .cnote/*.json 进内存快照（缺失文件忽略） */
  load(): Promise<void>;
  getItem(key: string): string | null;        // 同步读快照
  setItem(key: string, value: string): void;   // 更新快照 + 防抖 flush
  /** 强制写出所有待写文件（切库/关闭前调用） */
  flush(): Promise<void>;
  /** 插件数据：.cnote/plugins/<id>/data.json */
  readPluginData(id: string): Promise<unknown | null>;
  writePluginData(id: string, data: unknown): Promise<void>;
}
```

- **Key→file rule**: a key `cnote:<name>` maps to `.cnote/<name>.json`.
  `Workspace` uses `cnote:workspace` → `workspace.json`.
  `PluginManager`'s key is renamed `cnote:community-plugins` →
  `community-plugins.json`.
- **Snapshot**: `load()` reads each known config file (`workspace`,
  `appearance`, `community-plugins`) via `vault.read`; missing files are
  left absent (so `getItem` returns `null` → consumers use defaults).
  The set of preloaded names is fixed (the three above); plugin data is
  read on demand, not part of the snapshot.
- **Writes**: `setItem` updates the snapshot synchronously and schedules
  a per-file debounced (~300 ms) `vault.write` with 2-space-pretty JSON
  (values arrive already `JSON.stringify`'d by consumers; the store
  re-parses+re-stringifies for readability, falling back to the raw
  string if parse fails). `flush()` cancels timers and awaits all
  pending writes.
- Writing to `.cnote/*.json` fires vault `create`/`modify` events whose
  parent dir is `.cnote` (or root for the folder itself) — the file tree
  ignores these (dir not expanded / dotfile filtered), so no spurious
  refresh.

## Plugin persistent data

`Plugin` (in `src/plugins/plugins.ts`) gains:

```ts
protected loadData<T = unknown>(): Promise<T | null>;   // config.readPluginData(this.manifest.id)
protected saveData(data: unknown): Promise<void>;       // config.writePluginData(...)
```

The `PluginManager` holds the `VaultConfigStore` (it already receives it
as its `StorageLike` — narrow the constructor type to
`StorageLike & { readPluginData; writePluginData }`, or pass the store
explicitly) and injects it into each plugin at construction so the base
helpers can reach it. `manifest.id` is the plugin folder name.

Demo: `RecentFilesPlugin.onload` does `this.paths = (await
this.loadData<string[]>()) ?? []`, and after each update calls a
debounced `void this.saveData(this.paths)` — its recent list now
survives reloads, persisted under `.cnote/plugins/recent-files/data.json`.

## Hide dotfiles in the file tree

`createFileTreeView`'s directory listing filters out entries whose
`name` starts with `.` (so `.cnote` and any other dotfile/dir are
hidden). Applied wherever `vault.list(...)` results populate the tree's
`children` cache.

## Manager teardown

`PluginManager` gains `disposeAll(): void` — unloads every active plugin
(calls `onunload?()` + `Component.unload()`, reverting view/ribbon
registrations) without touching persisted enabled-state, used when
switching vaults. `App` is unchanged (still `getVault`/`setVault`/leaf
coordination); the boot/switch seam lives entirely in `main.ts` +
`FileExplorerPlugin`'s injected `openVault` callback.

## Testing (`node --test`; DOM-free)

- `test/config.test.ts` against `MemoryVault`: `load` reads existing
  `.cnote/*.json`; `getItem`/`setItem` round-trip through the snapshot;
  `flush` writes `.cnote/workspace.json` etc. with valid JSON; missing
  files → `getItem` null; `readPluginData`/`writePluginData` round-trip
  `.cnote/plugins/<id>/data.json`; dotfile-independent (config store
  doesn't list).
- `test/plugins.test.ts`: `loadData`/`saveData` reach the injected store
  (spy/MemoryVault); existing manager tests unchanged (a `MemoryStorage`
  still satisfies the narrowed contract, or provide a tiny stub with the
  two extra methods).
- Existing `workspace`/`app` tests unchanged.
- Gate, boot, folder switch, dotfile hiding, and recent-files
  persistence verified manually in the browser (standing
  no-headless-E2E instruction).
