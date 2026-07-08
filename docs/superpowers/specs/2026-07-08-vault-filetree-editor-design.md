# Vault + File Tree + Editor Design (end-to-end slice)

Date: 2026-07-08

Builds on the v3 workspace container
(`2026-07-08-workspace-v3-design.md`). The container is untouched except
for one small API addition (`listLeaves`); the file tree and editor are
the first real consumers of `registerView` / `createLeaf`.

## Scope

An end-to-end thin slice of Obsidian-like file editing in the browser:

- **Vault abstraction**: path-based, fully async, lazily listed (one
  directory level per call — a future WebDAV backend must never need a
  full traversal), full CRUD, `stat` for incremental metadata,
  `capabilities` for backend feature detection.
- **Backends**: File System Access API (Chromium-only, real local
  folders) and `MemoryVault` (Node tests, headless E2E, future demo).
- **File tree view** (left sidebar leaf, `registerView('file-tree')`):
  lazy folder expansion, full CRUD (new file, new folder, rename,
  delete), manual refresh, click file → opens/activates a markdown
  editor leaf in the main region.
- **Markdown editor view** (`registerView('markdown')`): CodeMirror 6
  with markdown syntax highlighting, auto-save (debounced + flush on
  destroy), leaf state `{ path }`.
- **Vault open flow**: picker button when no vault; the directory
  handle is persisted in IndexedDB so a reload can reopen the same
  folder with at most one permission prompt.

Out of scope (interface-ready where relevant): watch / external-change
detection (`capabilities.watch` reserved; FSA has no stable observer),
WebDAV or other network backends, link/metadata indexing, live
preview/rendering, plugins, multi-leaf same-file conflict resolution
(last writer wins).

## Modules

```
src/vault/vault.ts       ← Vault interface + path utils + MemoryVault
src/vault/fsAccess.ts    ← File System Access backend + IndexedDB handle store
src/views/fileTree.ts    ← file tree view factory + CRUD UI
src/views/editor.ts      ← CodeMirror 6 markdown editor view factory
src/views/views.css      ← styles for both views
src/main.ts              ← wiring: workspace + views + vault bootstrap
test/vault.test.ts       ← path utils + MemoryVault semantics
```

New dependencies: `codemirror`, `@codemirror/lang-markdown`,
`@codemirror/theme-one-dark`.

## Vault interface (`src/vault/vault.ts`)

Paths are POSIX-style strings relative to the vault root, no leading
slash; `''` is the root. Names may not contain `/`, be empty, or be
`..`. Exported utils: `joinPath`, `dirname`, `basename`,
`isValidName(name)`.

```ts
export interface VaultEntry { name: string; path: string; kind: 'file' | 'folder' }
export interface FileStat { kind: 'file' | 'folder'; mtime: number; size: number }
export interface VaultCapabilities { watch: boolean }

export interface Vault {
  readonly capabilities: VaultCapabilities;
  list(dirPath: string): Promise<VaultEntry[]>;  // one level; folders first, then files, each name-sorted
  read(path: string): Promise<string>;           // rejects if missing
  write(path: string, content: string): Promise<void>; // creates the file if missing (parent must exist)
  stat(path: string): Promise<FileStat | null>;  // null if missing
  mkdir(path: string): Promise<void>;            // parent must exist; rejects on duplicate
  rename(oldPath: string, newPath: string): Promise<void>; // files and folders; rejects if target exists
  remove(path: string): Promise<void>;           // file or folder (recursive)
}
```

`MemoryVault implements Vault` over an in-memory map — the reference
implementation for semantics, the Node test target, and the headless
E2E backend.

## File System Access backend (`src/vault/fsAccess.ts`)

- `openVaultViaPicker(): Promise<Vault>` —
  `showDirectoryPicker({ mode: 'readwrite' })`, stores the handle.
- Handle persistence: raw IndexedDB (db `cnote`, store `handles`, key
  `vault-dir`; no library). `getStoredVaultName(): Promise<string | null>`
  and `reopenStoredVault(): Promise<Vault | null>` —
  `queryPermission({ mode: 'readwrite' })`; if `'granted'` reopen
  silently at startup; if `'prompt'` the file tree shows a
  "重新打开 <name>" button whose click (user gesture) calls
  `requestPermission`.
- Path resolution walks segments from the root handle on every call —
  no handle cache in this slice (correctness over speed; fine for
  reasonable trees).
- `rename`: files use `FileSystemFileHandle.move()` (Chromium;
  lib.dom has no types yet → local type augmentation). Folder rename is
  implemented as recursive copy + delete inside the backend (FSA cannot
  move directories).
- `remove`: `removeEntry(name, { recursive: true })`.
- `capabilities: { watch: false }`.

## Workspace API additions

Two small container changes:

1. `Workspace.listLeaves(): Array<{ id: string; region: RegionKind; view: LeafView }>`
   — enumerate the active workspace's leaves. Needed to (a) avoid
   opening a second tab for an already-open file (activate instead),
   and (b) bootstrap the file-tree leaf into the left sidebar exactly
   once. Mirrors Obsidian's `iterateAllLeaves`.
2. `registerView` now emits a non-persisting full `layout-change` after
   registering. `createWorkspace()` renders the restored layout
   immediately, so views registered right after the call would
   otherwise stay stuck as placeholders until the next unrelated
   mutation; the emit upgrades them on the spot.

## File tree view (`src/views/fileTree.ts`)

`createFileTreeView(ctx)` returns a `ViewFactory`; `ctx` provides the
current vault (or null), vault-open callbacks, and an
`openFile(path)` callback (wired in main.ts).

- **No-vault state**: "选择文件夹" button (runs the picker); if a stored
  handle exists but permission is `'prompt'`, also "重新打开 <name>".
- **Tree**: root listed on vault open. Folder rows toggle expansion;
  children are `list()`ed on first expansion only (proves the lazy
  interface) and cached until refresh. File rows: click → `openFile`.
  Single selection highlight; the selected folder (or the selected
  file's parent, or root) is the target for new entries.
- **Toolbar** (lucide icons): new file (`FilePlus`), new folder
  (`FolderPlus`), refresh (`RefreshCw`, re-lists expanded dirs).
- **Row actions** (visible on hover): rename (`Pencil`) → inline input
  prefilled with the name; delete (`Trash2`) → `confirm()` dialog.
  New file/folder → inline input row in the target directory.
  Invalid names (empty, `/`, `..`, duplicates) show an inline error.
- After every CRUD op the affected directory is re-listed.

Open-file coordination rules (wired in main.ts):
- Open: if `listLeaves()` has a markdown leaf whose `state.path`
  matches → `setActiveLeaf`; else `createLeaf({ type: 'markdown',
  title: basename, state: { path } })`.
- Rename of an open file: create the new-path leaf first, then
  `closeLeaf` the old one (order matters — closing first could no-op if
  it is the region's last leaf and leave a stale tab).
- Delete of an open file: `closeLeaf` first (flushes its save), then
  `vault.remove`. If the close no-ops (sole tab), the editor's
  stat-guard (below) prevents the auto-save from resurrecting the file.

## Markdown editor view (`src/views/editor.ts`)

`createMarkdownEditorView(ctx)` returns a `ViewFactory` for type
`'markdown'`; `ctx` provides the current vault.

- CM6 `EditorView`: `basicSetup` (from the `codemirror` package),
  `markdown()` language, `oneDark` theme.
- `setState({ path })`: `vault.read(path)` → replace the document;
  shows inline error text if the file is missing or no vault is open.
- **Auto-save**: document changes arm a 1.5 s debounce; `destroy()`
  cancels the timer and flushes synchronously-initiated save. Every
  save first `stat`s the path and **skips silently if the file no
  longer exists** (guards the delete-while-open and sole-tab-close
  edge). On successful save, `ws.setStatusBar('right', '已保存 HH:MM:SS')`.
- `getState()` → `{ path }` (content lives in the vault, never in
  workspace persistence).

## main.ts wiring

- `createWorkspace` as today, then `registerView` both views (the
  registerView re-render upgrades any restored placeholder leaves).
- Vault bootstrap: `reopenStoredVault()` at startup (silent if already
  granted); vault availability is pushed into both view contexts, and
  the file tree re-renders on vault open.
- File-tree leaf bootstrap: if no `file-tree` leaf exists in the left
  region, `createLeaf({ type: 'file-tree', title: '文件' },
  { region: 'left' })` once at startup.
- **Headless E2E hook**: `?vault=memory` query param wires a seeded
  `MemoryVault` instead of FSA, so the whole slice is verifiable in
  headless Chromium (FSA's picker cannot be automated); the FSA path is
  verified manually.

## Testing

- `test/vault.test.ts` (`node --test`): path utils; full `MemoryVault`
  semantics — list order and laziness contract, read/write/stat,
  mkdir, rename (file + folder, target-exists rejection), recursive
  remove, invalid-name rejection.
- `test/workspace.test.ts`: add coverage for `listLeaves`.
- Views/FSA: headless Chromium via `?vault=memory` (tree CRUD, open,
  edit, auto-save round-trip through MemoryVault), plus manual FSA
  verification in a real Chromium session.
