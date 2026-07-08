# Vault + File Tree + Editor Implementation Plan (end-to-end slice)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Obsidian-like file editing in the browser, end to end: a lazy path-based Vault abstraction (File System Access + Memory backends), a full-CRUD file tree in the left sidebar, and a CodeMirror 6 markdown editor with auto-save — all as `registerView` consumers of the v3 workspace container.

**Architecture:** `src/vault/` holds the storage abstraction (interface + path utils + MemoryVault reference implementation, plus the FSA backend). `src/views/` holds the two view factories (file tree, editor) that talk only to the Vault interface and the Workspace public API. `src/main.ts` wires everything; the container gains exactly two small APIs (`listLeaves`, registerView re-render).

**Tech Stack:** Vite + TS, native DOM. New deps: `codemirror`, `@codemirror/lang-markdown`, `@codemirror/theme-one-dark` (lucide already present). `node --test` for vault + workspace logic; headless-Chromium E2E via a `?vault=memory` hook (FSA picker cannot be automated); FSA verified manually.

Reference spec: `docs/superpowers/specs/2026-07-08-vault-filetree-editor-design.md`

## Global Constraints

- Paths: POSIX-style relative strings, `''` = vault root, no leading slash. Names must not be empty, contain `/`, or be `.`/`..`.
- `Vault.list()` lists exactly one level (lazy contract for future network backends); folders first then files, each name-sorted (`localeCompare`).
- tsconfig rules as before; this plan adds `"DOM.Iterable"` to `lib` (Task 3 needs `FileSystemDirectoryHandle.entries()`).
- Auto-save: 1.5 s debounce; flush on destroy only if a save is pending; every save `stat`s first and silently skips if the file is gone.
- Container changes limited to: `collectLeaves` (pure fn), `Workspace.listLeaves()`, `registerView` emitting a non-persisting full layout-change.
- Chinese UI strings as written; error messages in Chinese.

---

### Task 1: Vault interface + path utils + MemoryVault

**Files:**
- Create: `src/vault/vault.ts`
- Create: `test/vault.test.ts`

**Interfaces:**
- Produces: `VaultEntry { name; path; kind: 'file' | 'folder' }`, `FileStat { kind; mtime; size }`, `VaultCapabilities { watch: boolean }`, `Vault` (interface: `capabilities`, `list`, `read`, `write`, `stat`, `mkdir`, `rename`, `remove` — exact signatures in the code below), path utils `isValidName(name)`, `joinPath(dir, name)`, `dirname(path)`, `basename(path)`, `splitPath(path)`, and `class MemoryVault implements Vault` with `constructor(seed?: Record<string, string>)` (auto-creates parent folders for seeded paths). Tasks 3–6 consume all of these.

- [ ] **Step 1: Write the failing tests**

Create `test/vault.test.ts`:

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidName,
  joinPath,
  dirname,
  basename,
  splitPath,
  MemoryVault,
} from '../src/vault/vault.ts';

test('path utils', () => {
  assert.equal(isValidName('a.md'), true);
  assert.equal(isValidName(''), false);
  assert.equal(isValidName('a/b'), false);
  assert.equal(isValidName('..'), false);
  assert.equal(isValidName('.'), false);

  assert.equal(joinPath('', 'a.md'), 'a.md');
  assert.equal(joinPath('dir', 'a.md'), 'dir/a.md');
  assert.equal(dirname('dir/sub/a.md'), 'dir/sub');
  assert.equal(dirname('a.md'), '');
  assert.equal(basename('dir/a.md'), 'a.md');
  assert.equal(basename('a.md'), 'a.md');
  assert.deepEqual(splitPath(''), []);
  assert.deepEqual(splitPath('a/b'), ['a', 'b']);
});

test('MemoryVault seeds files and auto-creates parent folders', async () => {
  const v = new MemoryVault({ 'notes/sub/deep.md': 'x', 'top.md': 'y' });
  const root = await v.list('');
  assert.deepEqual(root.map((e) => [e.kind, e.name]), [['folder', 'notes'], ['file', 'top.md']]);
  const notes = await v.list('notes');
  assert.deepEqual(notes.map((e) => e.path), ['notes/sub']);
  assert.equal(await v.read('notes/sub/deep.md'), 'x');
});

test('list: one level only, folders first then files, name-sorted; missing dir rejects', async () => {
  const v = new MemoryVault({ 'b.md': '', 'a.md': '', 'z/f.md': '', 'a/f.md': '' });
  const root = await v.list('');
  assert.deepEqual(root.map((e) => e.name), ['a', 'z', 'a.md', 'b.md']);
  await assert.rejects(v.list('missing'));
});

test('read/write/stat', async () => {
  const v = new MemoryVault();
  await assert.rejects(v.read('a.md'));
  assert.equal(await v.stat('a.md'), null);
  await v.write('a.md', 'hello');
  assert.equal(await v.read('a.md'), 'hello');
  const st = await v.stat('a.md');
  assert.equal(st.kind, 'file');
  assert.equal(st.size, 5);
  assert.ok(st.mtime > 0);
  assert.equal((await v.stat('')).kind, 'folder');
  await assert.rejects(v.write('nodir/a.md', 'x')); // 父目录不存在
});

test('mkdir: creates, rejects duplicates and bad names', async () => {
  const v = new MemoryVault();
  await v.mkdir('docs');
  assert.equal((await v.stat('docs')).kind, 'folder');
  await assert.rejects(v.mkdir('docs'));
  await assert.rejects(v.mkdir('bad/../name'));
  await assert.rejects(v.mkdir('no-parent/child'));
});

test('rename file; rejects when target exists or source missing', async () => {
  const v = new MemoryVault({ 'a.md': 'A', 'b.md': 'B' });
  await v.rename('a.md', 'c.md');
  assert.equal(await v.read('c.md'), 'A');
  assert.equal(await v.stat('a.md'), null);
  await assert.rejects(v.rename('c.md', 'b.md')); // 目标已存在
  await assert.rejects(v.rename('ghost.md', 'x.md'));
});

test('rename folder moves all descendants', async () => {
  const v = new MemoryVault({ 'dir/a.md': '1', 'dir/sub/b.md': '2' });
  await v.rename('dir', 'renamed');
  assert.equal(await v.read('renamed/a.md'), '1');
  assert.equal(await v.read('renamed/sub/b.md'), '2');
  assert.equal(await v.stat('dir'), null);
});

test('remove: file, recursive folder, missing rejects, root rejects', async () => {
  const v = new MemoryVault({ 'a.md': '', 'dir/b.md': '', 'dir/sub/c.md': '' });
  await v.remove('a.md');
  assert.equal(await v.stat('a.md'), null);
  await v.remove('dir');
  assert.equal(await v.stat('dir'), null);
  assert.equal(await v.stat('dir/sub/c.md'), null);
  await assert.rejects(v.remove('ghost'));
  await assert.rejects(v.remove(''));
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test test/vault.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/vault/vault.ts`**

```ts
// =====================================================================
// Vault — 文件存储抽象。路径为相对 vault 根的 POSIX 风格字符串，'' 表示根。
// 接口全异步、list 只列一层（惰性契约：将来的 WebDAV 后端不需要全量遍历）。
// =====================================================================

export interface VaultEntry {
  name: string;
  path: string;
  kind: 'file' | 'folder';
}

export interface FileStat {
  kind: 'file' | 'folder';
  mtime: number;
  size: number;
}

export interface VaultCapabilities {
  watch: boolean;
}

export interface Vault {
  readonly capabilities: VaultCapabilities;
  /** 只列一层；文件夹在前、文件在后，各自按名称排序 */
  list(dirPath: string): Promise<VaultEntry[]>;
  /** 文件不存在时 reject */
  read(path: string): Promise<string>;
  /** 文件不存在则创建（父目录必须已存在） */
  write(path: string, content: string): Promise<void>;
  /** 不存在返回 null */
  stat(path: string): Promise<FileStat | null>;
  /** 父目录必须已存在；重名 reject */
  mkdir(path: string): Promise<void>;
  /** 文件与文件夹皆可；目标已存在时 reject */
  rename(oldPath: string, newPath: string): Promise<void>;
  /** 文件或文件夹（递归） */
  remove(path: string): Promise<void>;
}

// ---- 路径工具 ----

export function isValidName(name: string): boolean {
  return name.length > 0 && name !== '.' && name !== '..' && !name.includes('/');
}

export function joinPath(dir: string, name: string): string {
  return dir === '' ? name : `${dir}/${name}`;
}

export function dirname(path: string): string {
  const i = path.lastIndexOf('/');
  return i === -1 ? '' : path.slice(0, i);
}

export function basename(path: string): string {
  const i = path.lastIndexOf('/');
  return i === -1 ? path : path.slice(i + 1);
}

export function splitPath(path: string): string[] {
  return path === '' ? [] : path.split('/');
}

// ---- MemoryVault：语义参考实现（Node 测试 / 无头 E2E / 演示） ----

export class MemoryVault implements Vault {
  readonly capabilities: VaultCapabilities = { watch: false };
  private folders = new Set<string>(['']);
  private files = new Map<string, { content: string; mtime: number }>();

  constructor(seed?: Record<string, string>) {
    if (!seed) return;
    for (const [path, content] of Object.entries(seed)) {
      let dir = dirname(path);
      const missing: string[] = [];
      while (dir !== '' && !this.folders.has(dir)) {
        missing.unshift(dir);
        dir = dirname(dir);
      }
      for (const d of missing) this.folders.add(d);
      this.files.set(path, { content, mtime: Date.now() });
    }
  }

  async list(dirPath: string): Promise<VaultEntry[]> {
    if (!this.folders.has(dirPath)) throw new Error(`目录不存在: "${dirPath}"`);
    const folders: VaultEntry[] = [];
    const files: VaultEntry[] = [];
    for (const f of this.folders) {
      if (f !== '' && dirname(f) === dirPath) {
        folders.push({ name: basename(f), path: f, kind: 'folder' });
      }
    }
    for (const p of this.files.keys()) {
      if (dirname(p) === dirPath) {
        files.push({ name: basename(p), path: p, kind: 'file' });
      }
    }
    const byName = (a: VaultEntry, b: VaultEntry) => a.name.localeCompare(b.name);
    folders.sort(byName);
    files.sort(byName);
    return [...folders, ...files];
  }

  async read(path: string): Promise<string> {
    const file = this.files.get(path);
    if (!file) throw new Error(`文件不存在: "${path}"`);
    return file.content;
  }

  async write(path: string, content: string): Promise<void> {
    if (!isValidName(basename(path))) throw new Error(`非法名称: "${basename(path)}"`);
    if (!this.folders.has(dirname(path))) throw new Error(`父目录不存在: "${dirname(path)}"`);
    if (this.folders.has(path)) throw new Error(`已存在同名文件夹: "${path}"`);
    this.files.set(path, { content, mtime: Date.now() });
  }

  async stat(path: string): Promise<FileStat | null> {
    if (this.folders.has(path)) return { kind: 'folder', mtime: 0, size: 0 };
    const file = this.files.get(path);
    if (!file) return null;
    return { kind: 'file', mtime: file.mtime, size: file.content.length };
  }

  async mkdir(path: string): Promise<void> {
    if (!isValidName(basename(path))) throw new Error(`非法名称: "${basename(path)}"`);
    if (!this.folders.has(dirname(path))) throw new Error(`父目录不存在: "${dirname(path)}"`);
    if (this.folders.has(path) || this.files.has(path)) throw new Error(`已存在: "${path}"`);
    this.folders.add(path);
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    if (!isValidName(basename(newPath))) throw new Error(`非法名称: "${basename(newPath)}"`);
    if (this.folders.has(newPath) || this.files.has(newPath)) throw new Error(`目标已存在: "${newPath}"`);
    if (!this.folders.has(dirname(newPath))) throw new Error(`父目录不存在: "${dirname(newPath)}"`);
    const file = this.files.get(oldPath);
    if (file) {
      this.files.delete(oldPath);
      this.files.set(newPath, { ...file, mtime: Date.now() });
      return;
    }
    if (this.folders.has(oldPath)) {
      const prefix = `${oldPath}/`;
      for (const f of [...this.folders]) {
        if (f === oldPath || f.startsWith(prefix)) {
          this.folders.delete(f);
          this.folders.add(newPath + f.slice(oldPath.length));
        }
      }
      for (const p of [...this.files.keys()]) {
        if (p.startsWith(prefix)) {
          const v = this.files.get(p)!;
          this.files.delete(p);
          this.files.set(newPath + p.slice(oldPath.length), v);
        }
      }
      return;
    }
    throw new Error(`源不存在: "${oldPath}"`);
  }

  async remove(path: string): Promise<void> {
    if (path === '') throw new Error('不能删除根目录');
    if (this.files.delete(path)) return;
    if (this.folders.has(path)) {
      const prefix = `${path}/`;
      for (const f of [...this.folders]) {
        if (f === path || f.startsWith(prefix)) this.folders.delete(f);
      }
      for (const p of [...this.files.keys()]) {
        if (p.startsWith(prefix)) this.files.delete(p);
      }
      return;
    }
    throw new Error(`路径不存在: "${path}"`);
  }
}
```

- [ ] **Step 4: Run to verify pass**

Run: `node --test test/vault.test.ts`
Expected: PASS — 8 pass, 0 fail. Also `npx tsc --noEmit` clean.

- [ ] **Step 5: Commit**

```bash
git add src/vault/vault.ts test/vault.test.ts
git commit -m "vault: add Vault interface, path utils, and MemoryVault reference backend"
```

---

### Task 2: Workspace API additions

**Files:**
- Modify: `src/workspace/workspace.ts`
- Modify: `test/workspace.test.ts`

**Interfaces:**
- Produces: pure `collectLeaves(root: PaneNode): LeafNode[]` (tree section); `Workspace.listLeaves(): Array<{ id: string; region: RegionKind; view: LeafView }>`; `registerView` now calls `this.commit(false)` after registering (non-persisting full layout-change). Task 6 consumes `listLeaves`.

- [ ] **Step 1: Append failing tests to `test/workspace.test.ts`**

```ts
test('listLeaves enumerates all leaves with their regions', () => {
  const { ws } = makeWs();
  const all = ws.listLeaves();
  assert.equal(all.length, 5); // Files/Search + Untitled + Outline/Backlinks
  assert.deepEqual(
    all.map((l) => [l.region, l.view.title]).sort(),
    [['left', 'Files'], ['left', 'Search'], ['main', 'Untitled'], ['right', 'Backlinks'], ['right', 'Outline']].sort(),
  );
  const id = ws.createLeaf({ type: 'markdown', title: 'x.md', state: { path: 'x.md' } });
  const found = ws.listLeaves().find((l) => l.id === id);
  assert.equal(found.region, 'main');
  assert.deepEqual(found.view.state, { path: 'x.md' });
});

test('registerView emits a non-persisting full layout-change', () => {
  const { ws, storage } = makeWs();
  const savedBefore = storage.getItem(STORAGE_KEY);
  const changes = [];
  ws.on('layout-change', (c) => changes.push(c.parts));
  ws.registerView('late-view', () => ({ el: {} }));
  assert.equal(changes.at(-1), 'all');
  assert.equal(storage.getItem(STORAGE_KEY), savedBefore);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test test/workspace.test.ts` — FAIL (`listLeaves` missing; second test gets no event).

- [ ] **Step 3: Implement**

Append to the tree-model section of `src/workspace/workspace.ts` (after `updateLeaf`):

```ts
export function collectLeaves(root: PaneNode): LeafNode[] {
  if (root.type === 'tabs') return [...root.children];
  return root.children.flatMap((child) => collectLeaves(child));
}
```

In `registerView`, after `this.factories.set(type, factory);` add:

```ts
    // 迟到注册也能生效：createWorkspace() 会立即渲染已恢复的布局，
    // 之后注册的视图类型靠这次重渲染替换掉占位内容。
    this.commit(false);
```

Add to the `Workspace` class (near `getLeaf`):

```ts
  listLeaves(): Array<{ id: string; region: RegionKind; view: LeafView }> {
    const result: Array<{ id: string; region: RegionKind; view: LeafView }> = [];
    const ws = getActiveWorkspace(this.root);
    for (const kind of REGION_KINDS) {
      for (const leaf of collectLeaves(ws[kind].root)) {
        result.push({ id: leaf.id, region: kind, view: leaf.view });
      }
    }
    return result;
  }
```

- [ ] **Step 4: Run to verify pass**

Run: `npm test` — all pass (35 in workspace file + 8 vault). `npx tsc --noEmit` clean.

- [ ] **Step 5: Commit**

```bash
git add src/workspace/workspace.ts test/workspace.test.ts
git commit -m "workspace: add listLeaves and re-render on registerView"
```

---

### Task 3: File System Access backend

**Files:**
- Create: `src/vault/fsAccess.ts`
- Modify: `tsconfig.json` (add `"DOM.Iterable"` to `lib`)

**Interfaces:**
- Consumes: `Vault`, `VaultEntry`, `FileStat`, path utils from Task 1.
- Produces: `openVaultViaPicker(): Promise<Vault>` (user-gesture; stores the handle), `getStoredVaultInfo(): Promise<{ name: string; permission: PermissionState } | null>`, `reopenStoredVault(options?: { request?: boolean }): Promise<Vault | null>`. Task 6 consumes these. No Node tests (browser-only APIs) — type-check + manual/E2E verification.

- [ ] **Step 1: tsconfig lib**

In `tsconfig.json` change `"lib": ["ES2023", "DOM"]` to `"lib": ["ES2023", "DOM", "DOM.Iterable"]`.

- [ ] **Step 2: Implement `src/vault/fsAccess.ts`**

```ts
import type { Vault, VaultCapabilities, VaultEntry, FileStat } from './vault.ts';
import { joinPath, dirname, basename, splitPath, isValidName } from './vault.ts';

// File System Access API 的 picker / 权限 / move 尚未进入 lib.dom，本地补型。
declare global {
  interface Window {
    showDirectoryPicker(options?: { mode?: 'read' | 'readwrite' }): Promise<FileSystemDirectoryHandle>;
  }
  interface FileSystemHandle {
    queryPermission(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>;
    requestPermission(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>;
  }
  interface FileSystemFileHandle {
    move(parent: FileSystemDirectoryHandle, newName: string): Promise<void>;
  }
}

// ---- IndexedDB 句柄存储（刷新后重开上次的文件夹） ----

const DB_NAME = 'cnote';
const STORE = 'handles';
const VAULT_KEY = 'vault-dir';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(key: string): Promise<unknown> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function storedHandle(): Promise<FileSystemDirectoryHandle | null> {
  try {
    return ((await idbGet(VAULT_KEY)) as FileSystemDirectoryHandle | undefined) ?? null;
  } catch {
    return null;
  }
}

// ---- 后端实现：每次调用从根句柄按路径段下钻（不缓存句柄，正确性优先） ----

class FsAccessVault implements Vault {
  readonly capabilities: VaultCapabilities = { watch: false };
  private rootHandle: FileSystemDirectoryHandle;

  constructor(root: FileSystemDirectoryHandle) {
    this.rootHandle = root;
  }

  private async dirHandle(dirPath: string, create = false): Promise<FileSystemDirectoryHandle> {
    let handle = this.rootHandle;
    for (const seg of splitPath(dirPath)) {
      handle = await handle.getDirectoryHandle(seg, { create });
    }
    return handle;
  }

  private async fileHandle(path: string, create = false): Promise<FileSystemFileHandle> {
    const dir = await this.dirHandle(dirname(path));
    return dir.getFileHandle(basename(path), { create });
  }

  async list(dirPath: string): Promise<VaultEntry[]> {
    const dir = await this.dirHandle(dirPath);
    const folders: VaultEntry[] = [];
    const files: VaultEntry[] = [];
    for await (const [name, handle] of dir.entries()) {
      const entry: VaultEntry = {
        name,
        path: joinPath(dirPath, name),
        kind: handle.kind === 'directory' ? 'folder' : 'file',
      };
      (entry.kind === 'folder' ? folders : files).push(entry);
    }
    const byName = (a: VaultEntry, b: VaultEntry) => a.name.localeCompare(b.name);
    folders.sort(byName);
    files.sort(byName);
    return [...folders, ...files];
  }

  async read(path: string): Promise<string> {
    const fh = await this.fileHandle(path);
    const file = await fh.getFile();
    return file.text();
  }

  async write(path: string, content: string): Promise<void> {
    const fh = await this.fileHandle(path, true);
    const writable = await fh.createWritable();
    await writable.write(content);
    await writable.close();
  }

  async stat(path: string): Promise<FileStat | null> {
    if (path === '') return { kind: 'folder', mtime: 0, size: 0 };
    let dir: FileSystemDirectoryHandle;
    try {
      dir = await this.dirHandle(dirname(path));
    } catch {
      return null;
    }
    const name = basename(path);
    try {
      const fh = await dir.getFileHandle(name);
      const file = await fh.getFile();
      return { kind: 'file', mtime: file.lastModified, size: file.size };
    } catch {
      // 不是文件，试目录
    }
    try {
      await dir.getDirectoryHandle(name);
      return { kind: 'folder', mtime: 0, size: 0 };
    } catch {
      return null;
    }
  }

  async mkdir(path: string): Promise<void> {
    if (!isValidName(basename(path))) throw new Error(`非法名称: "${basename(path)}"`);
    if (await this.stat(path)) throw new Error(`已存在: "${path}"`);
    const parent = await this.dirHandle(dirname(path));
    await parent.getDirectoryHandle(basename(path), { create: true });
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    if (!isValidName(basename(newPath))) throw new Error(`非法名称: "${basename(newPath)}"`);
    if (await this.stat(newPath)) throw new Error(`目标已存在: "${newPath}"`);
    const st = await this.stat(oldPath);
    if (!st) throw new Error(`源不存在: "${oldPath}"`);
    if (st.kind === 'file') {
      const fh = await this.fileHandle(oldPath);
      const targetDir = await this.dirHandle(dirname(newPath));
      await fh.move(targetDir, basename(newPath));
      return;
    }
    // FSA 不支持目录移动：递归复制 + 删除
    await this.copyFolder(oldPath, newPath);
    await this.remove(oldPath);
  }

  private async copyFolder(src: string, dest: string): Promise<void> {
    await this.dirHandle(dest, true);
    for (const entry of await this.list(src)) {
      const destChild = joinPath(dest, entry.name);
      if (entry.kind === 'folder') await this.copyFolder(entry.path, destChild);
      else await this.write(destChild, await this.read(entry.path));
    }
  }

  async remove(path: string): Promise<void> {
    if (path === '') throw new Error('不能删除根目录');
    const dir = await this.dirHandle(dirname(path));
    await dir.removeEntry(basename(path), { recursive: true });
  }
}

// ---- 对外入口 ----

export async function openVaultViaPicker(): Promise<Vault> {
  const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
  await idbSet(VAULT_KEY, handle).catch(() => {});
  return new FsAccessVault(handle);
}

export async function getStoredVaultInfo(): Promise<{ name: string; permission: PermissionState } | null> {
  const handle = await storedHandle();
  if (!handle) return null;
  const permission = await handle.queryPermission({ mode: 'readwrite' });
  return { name: handle.name, permission };
}

/** 已授权时静默重开；options.request=true 时（需用户手势）弹出权限请求 */
export async function reopenStoredVault(options?: { request?: boolean }): Promise<Vault | null> {
  const handle = await storedHandle();
  if (!handle) return null;
  let permission = await handle.queryPermission({ mode: 'readwrite' });
  if (permission !== 'granted' && options?.request) {
    permission = await handle.requestPermission({ mode: 'readwrite' });
  }
  return permission === 'granted' ? new FsAccessVault(handle) : null;
}
```

- [ ] **Step 3: Verify types and tests**

Run: `npx tsc --noEmit && npm test`
Expected: clean / all pass (fsAccess has no Node tests; the DOM.Iterable lib addition must not break anything).

- [ ] **Step 4: Commit**

```bash
git add src/vault/fsAccess.ts tsconfig.json
git commit -m "vault: add File System Access backend with IndexedDB handle persistence"
```

---

### Task 4: Markdown editor view (CodeMirror 6)

**Files:**
- Create: `src/views/editor.ts`
- Create: `src/views/views.css` (editor part; Task 5 appends tree styles)
- Modify: `package.json` (new deps)

**Interfaces:**
- Consumes: `Vault` (Task 1); `ViewFactory`, `Workspace` types (container).
- Produces: `interface EditorContext { getVault(): Vault | null; workspace: Workspace; onVaultChanged(cb: () => void): void }`, `createMarkdownEditorView(ctx: EditorContext): ViewFactory` for view type `'markdown'` with leaf state `{ path: string }`. Task 6 consumes.

- [ ] **Step 1: Install dependencies**

Run: `pnpm add codemirror @codemirror/lang-markdown @codemirror/theme-one-dark`

- [ ] **Step 2: Implement `src/views/editor.ts`**

```ts
import { EditorView, basicSetup } from 'codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { oneDark } from '@codemirror/theme-one-dark';
import type { Vault } from '../vault/vault.ts';
import type { ViewFactory, Workspace } from '../workspace/workspace.ts';

export interface EditorContext {
  getVault(): Vault | null;
  workspace: Workspace;
  /** vault 打开/切换后通知（用于恢复布局时 vault 迟到的场景） */
  onVaultChanged(cb: () => void): void;
}

interface MarkdownLeafState {
  path: string;
}

// Markdown 编辑视图：CodeMirror 6 + 防抖自动保存。
// 内容只存在 vault 里，工作区持久化的 leaf state 仅存 { path }。
export function createMarkdownEditorView(ctx: EditorContext): ViewFactory {
  return () => {
    const el = document.createElement('div');
    el.className = 'markdown-editor';
    const message = document.createElement('div');
    message.className = 'markdown-editor__message';
    el.appendChild(message);

    let path = '';
    let cm: EditorView | null = null;
    let saveTimer: number | null = null;
    let loadVersion = 0;

    function showMessage(text: string): void {
      message.textContent = text;
      message.style.display = 'block';
    }

    async function save(): Promise<void> {
      if (!cm || path === '') return;
      const vault = ctx.getVault();
      if (!vault) return;
      // 文件已被删除时静默跳过：避免自动保存复活刚删掉的文件
      if (!(await vault.stat(path))) return;
      await vault.write(path, cm.state.doc.toString());
      const now = new Date();
      ctx.workspace.setStatusBar('right', `已保存 ${now.toLocaleTimeString('zh-CN', { hour12: false })}`);
    }

    function armSave(): void {
      if (saveTimer !== null) clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        saveTimer = null;
        void save();
      }, 1500);
    }

    function cancelPendingSave(): void {
      if (saveTimer !== null) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
    }

    async function load(target: string): Promise<void> {
      path = target;
      const version = ++loadVersion;
      const vault = ctx.getVault();
      if (!vault) {
        showMessage('尚未打开文件夹');
        return;
      }
      let content: string;
      try {
        content = await vault.read(target);
      } catch {
        if (version === loadVersion) showMessage(`文件不存在: ${target}`);
        return;
      }
      if (version !== loadVersion) return;
      message.style.display = 'none';
      if (!cm) {
        cm = new EditorView({
          doc: content,
          extensions: [
            basicSetup,
            markdown(),
            oneDark,
            EditorView.updateListener.of((update) => {
              if (update.docChanged) armSave();
            }),
          ],
          parent: el,
        });
      } else {
        cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: content } });
        cancelPendingSave(); // 载入不算编辑
      }
    }

    ctx.onVaultChanged(() => {
      // 恢复布局时 vault 可能迟到；就绪后补一次加载
      if (!cm && path !== '') void load(path);
    });

    return {
      el,
      setState(state: unknown) {
        const s = state as MarkdownLeafState | null;
        if (s && typeof s.path === 'string' && s.path !== '') void load(s.path);
        else showMessage('无效的文件路径');
      },
      getState() {
        return { path };
      },
      destroy() {
        if (saveTimer !== null) {
          cancelPendingSave();
          void save(); // 有未落盘的编辑才冲刷
        }
        cm?.destroy();
      },
    };
  };
}
```

- [ ] **Step 3: Create `src/views/views.css` (editor part)**

```css
.markdown-editor {
  height: 100%;
}

.markdown-editor .cm-editor {
  height: 100%;
}

.markdown-editor__message {
  color: #8a8a8a;
  display: none;
}
```

- [ ] **Step 4: Verify types**

Run: `npx tsc --noEmit`
Expected: clean.

- [ ] **Step 5: Commit**

```bash
git add src/views/editor.ts src/views/views.css package.json pnpm-lock.yaml
git commit -m "views: add CodeMirror 6 markdown editor view with debounced auto-save"
```

---

### Task 5: File tree view

**Files:**
- Create: `src/views/fileTree.ts`
- Modify: `src/views/views.css` (append tree styles)

**Interfaces:**
- Consumes: `Vault`, `VaultEntry`, path utils (Task 1); `ViewFactory` (container); lucide icons.
- Produces: `interface FileTreeContext { getVault(): Vault | null; onVaultChanged(cb: () => void): void; getStoredVaultName(): Promise<string | null>; openStoredVault(): Promise<boolean>; openNewVault(): Promise<boolean>; openFile(path: string): void; didRenameFile(oldPath: string, newPath: string): void; willDeleteFile(path: string): void }`, `createFileTreeView(ctx: FileTreeContext): ViewFactory` for view type `'file-tree'`. Task 6 consumes.

- [ ] **Step 1: Implement `src/views/fileTree.ts`**

```ts
import type { Vault, VaultEntry } from '../vault/vault.ts';
import { joinPath, dirname, isValidName } from '../vault/vault.ts';
import type { ViewFactory } from '../workspace/workspace.ts';
import {
  createElement as createLucideElement,
  ChevronDown,
  ChevronRight,
  FilePlus,
  FolderPlus,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide';
import type { IconNode } from 'lucide';

export interface FileTreeContext {
  getVault(): Vault | null;
  onVaultChanged(cb: () => void): void;
  getStoredVaultName(): Promise<string | null>;
  /** 需用户手势；成功打开返回 true */
  openStoredVault(): Promise<boolean>;
  openNewVault(): Promise<boolean>;
  openFile(path: string): void;
  /** 已打开文件被重命名后由 main 处理 leaf（先建新再关旧） */
  didRenameFile(oldPath: string, newPath: string): void;
  /** 删除前由 main 关闭对应 leaf（编辑器的 stat 守卫兜底） */
  willDeleteFile(path: string): void;
}

type Editing =
  | { mode: 'create-file' | 'create-folder'; dir: string }
  | { mode: 'rename'; entry: VaultEntry }
  | null;

function icon(node: IconNode): SVGElement {
  const el = createLucideElement(node);
  el.setAttribute('width', '14');
  el.setAttribute('height', '14');
  return el;
}

// 文件树视图：惰性展开（点开才 list 该层）+ 完整 CRUD。
export function createFileTreeView(ctx: FileTreeContext): ViewFactory {
  return () => {
    const el = document.createElement('div');
    el.className = 'file-tree';

    const expanded = new Set<string>();
    const children = new Map<string, VaultEntry[]>();
    let selected: VaultEntry | null = null;
    let editing: Editing = null;
    let errorText = '';

    ctx.onVaultChanged(() => void refreshAll());

    async function listDir(dir: string): Promise<void> {
      const vault = ctx.getVault();
      if (!vault) return;
      children.set(dir, await vault.list(dir));
    }

    async function refreshAll(): Promise<void> {
      const vault = ctx.getVault();
      if (!vault) {
        render();
        return;
      }
      await listDir('');
      for (const dir of [...expanded]) {
        try {
          await listDir(dir);
        } catch {
          expanded.delete(dir); // 目录已不存在
          children.delete(dir);
        }
      }
      render();
    }

    // 新建/重命名/删除后刷新受影响目录
    async function afterMutation(dir: string): Promise<void> {
      errorText = '';
      editing = null;
      try {
        await listDir(dir);
      } catch {
        /* 目录本身没了，交给下次全量刷新 */
      }
      render();
    }

    function targetDir(): string {
      if (!selected) return '';
      return selected.kind === 'folder' ? selected.path : dirname(selected.path);
    }

    function render(): void {
      el.innerHTML = '';
      const vault = ctx.getVault();
      if (!vault) {
        renderEmptyState();
        return;
      }
      el.append(buildToolbar(), buildList());
    }

    function renderEmptyState(): void {
      const box = document.createElement('div');
      box.className = 'file-tree__empty';
      const pick = document.createElement('button');
      pick.type = 'button';
      pick.className = 'file-tree__open-btn';
      pick.textContent = '选择文件夹';
      pick.addEventListener('click', () => {
        void ctx.openNewVault().then((ok) => {
          if (ok) void refreshAll();
        });
      });
      box.appendChild(pick);
      void ctx.getStoredVaultName().then((name) => {
        if (!name) return;
        const reopen = document.createElement('button');
        reopen.type = 'button';
        reopen.className = 'file-tree__open-btn';
        reopen.textContent = `重新打开 "${name}"`;
        reopen.addEventListener('click', () => {
          void ctx.openStoredVault().then((ok) => {
            if (ok) void refreshAll();
          });
        });
        box.insertBefore(reopen, pick);
      });
      el.appendChild(box);
    }

    function buildToolbar(): HTMLElement {
      const bar = document.createElement('div');
      bar.className = 'file-tree__toolbar';
      const actions: Array<{ node: IconNode; title: string; onClick: () => void }> = [
        {
          node: FilePlus,
          title: '新建文件',
          onClick: () => {
            editing = { mode: 'create-file', dir: targetDir() };
            expanded.add(targetDir());
            void ensureListed(targetDir()).then(render);
          },
        },
        {
          node: FolderPlus,
          title: '新建文件夹',
          onClick: () => {
            editing = { mode: 'create-folder', dir: targetDir() };
            expanded.add(targetDir());
            void ensureListed(targetDir()).then(render);
          },
        },
        { node: RefreshCw, title: '刷新', onClick: () => void refreshAll() },
      ];
      for (const action of actions) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'file-tree__tool';
        btn.title = action.title;
        btn.appendChild(icon(action.node));
        btn.addEventListener('click', action.onClick);
        bar.appendChild(btn);
      }
      return bar;
    }

    async function ensureListed(dir: string): Promise<void> {
      if (!children.has(dir)) await listDir(dir).catch(() => {});
    }

    function buildList(): HTMLElement {
      const list = document.createElement('div');
      list.className = 'file-tree__list';
      if (errorText) {
        const err = document.createElement('div');
        err.className = 'file-tree__error';
        err.textContent = errorText;
        list.appendChild(err);
      }
      if (editing && editing.mode !== 'rename' && editing.dir === '') {
        list.appendChild(buildInputRow(0));
      }
      appendDir(list, '', 0);
      return list;
    }

    function appendDir(list: HTMLElement, dir: string, depth: number): void {
      for (const entry of children.get(dir) ?? []) {
        if (editing?.mode === 'rename' && editing.entry.path === entry.path) {
          list.appendChild(buildInputRow(depth, entry));
          continue;
        }
        list.appendChild(buildRow(entry, depth));
        if (entry.kind === 'folder') {
          if (editing && editing.mode !== 'rename' && editing.dir === entry.path) {
            list.appendChild(buildInputRow(depth + 1));
          }
          if (expanded.has(entry.path)) appendDir(list, entry.path, depth + 1);
        }
      }
    }

    function buildRow(entry: VaultEntry, depth: number): HTMLElement {
      const row = document.createElement('div');
      row.className = 'file-tree__row';
      row.classList.toggle('file-tree__row--selected', selected?.path === entry.path);
      row.style.paddingLeft = `${8 + depth * 14}px`;

      if (entry.kind === 'folder') {
        row.appendChild(icon(expanded.has(entry.path) ? ChevronDown : ChevronRight));
      } else {
        const spacer = document.createElement('span');
        spacer.className = 'file-tree__spacer';
        row.appendChild(spacer);
      }

      const name = document.createElement('span');
      name.className = 'file-tree__name';
      name.textContent = entry.name;
      row.appendChild(name);

      const actions = document.createElement('span');
      actions.className = 'file-tree__row-actions';
      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.title = '重命名';
      renameBtn.appendChild(icon(Pencil));
      renameBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        editing = { mode: 'rename', entry };
        errorText = '';
        render();
      });
      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.title = '删除';
      deleteBtn.appendChild(icon(Trash2));
      deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        void handleDelete(entry);
      });
      actions.append(renameBtn, deleteBtn);
      row.appendChild(actions);

      row.addEventListener('click', () => {
        selected = entry;
        if (entry.kind === 'folder') {
          if (expanded.has(entry.path)) {
            expanded.delete(entry.path);
            render();
          } else {
            expanded.add(entry.path);
            void ensureListed(entry.path).then(render);
          }
        } else {
          render();
          ctx.openFile(entry.path);
        }
      });
      return row;
    }

    function buildInputRow(depth: number, renameTarget?: VaultEntry): HTMLElement {
      const row = document.createElement('div');
      row.className = 'file-tree__input-row';
      row.style.paddingLeft = `${8 + depth * 14}px`;
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'file-tree__input';
      if (renameTarget) input.value = renameTarget.name;
      row.appendChild(input);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') void confirmInput(input.value.trim(), renameTarget);
        if (e.key === 'Escape') {
          editing = null;
          errorText = '';
          render();
        }
      });
      queueMicrotask(() => {
        input.focus();
        input.select();
      });
      return row;
    }

    async function confirmInput(name: string, renameTarget?: VaultEntry): Promise<void> {
      const vault = ctx.getVault();
      if (!vault || !editing) return;
      if (!isValidName(name)) {
        errorText = `非法名称: "${name}"`;
        render();
        return;
      }
      try {
        if (editing.mode === 'rename' && renameTarget) {
          const newPath = joinPath(dirname(renameTarget.path), name);
          if (newPath !== renameTarget.path) {
            await vault.rename(renameTarget.path, newPath);
            if (renameTarget.kind === 'file') ctx.didRenameFile(renameTarget.path, newPath);
            if (renameTarget.kind === 'folder') {
              // 展开/缓存键跟着改
              for (const d of [...expanded]) {
                if (d === renameTarget.path || d.startsWith(`${renameTarget.path}/`)) {
                  expanded.delete(d);
                  expanded.add(newPath + d.slice(renameTarget.path.length));
                }
              }
              children.clear();
              await listDir('');
              for (const d of [...expanded]) await listDir(d).catch(() => expanded.delete(d));
            }
          }
          await afterMutation(dirname(renameTarget.path));
        } else if (editing.mode === 'create-file') {
          await vault.write(joinPath(editing.dir, name), '');
          await afterMutation(editing.dir);
        } else if (editing.mode === 'create-folder') {
          await vault.mkdir(joinPath(editing.dir, name));
          await afterMutation(editing.dir);
        }
      } catch (err) {
        errorText = err instanceof Error ? err.message : String(err);
        render();
      }
    }

    async function handleDelete(entry: VaultEntry): Promise<void> {
      const vault = ctx.getVault();
      if (!vault) return;
      const hint = entry.kind === 'folder' ? '（含其中所有内容）' : '';
      if (!window.confirm(`删除 "${entry.path}"${hint}？`)) return;
      if (entry.kind === 'file') ctx.willDeleteFile(entry.path);
      try {
        await vault.remove(entry.path);
        if (selected?.path === entry.path) selected = null;
        expanded.delete(entry.path);
        children.delete(entry.path);
        await afterMutation(dirname(entry.path));
      } catch (err) {
        errorText = err instanceof Error ? err.message : String(err);
        render();
      }
    }

    void refreshAll();

    return {
      el,
      destroy() {
        /* 无外部资源 */
      },
    };
  };
}
```

- [ ] **Step 2: Append tree styles to `src/views/views.css`**

```css
.file-tree {
  height: 100%;
  display: flex;
  flex-direction: column;
  font-size: 13px;
}

.file-tree__toolbar {
  display: flex;
  gap: 2px;
  padding: 4px;
  border-bottom: 1px solid #363636;
  flex-shrink: 0;
}

.file-tree__tool {
  border: none;
  background: transparent;
  color: #dcddde;
  cursor: pointer;
  padding: 4px;
  border-radius: 4px;
  display: flex;
  align-items: center;
}

.file-tree__tool:hover {
  background: #363636;
}

.file-tree__list {
  flex: 1;
  overflow: auto;
  padding: 4px 0;
}

.file-tree__row {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  cursor: pointer;
  white-space: nowrap;
  color: #dcddde;
}

.file-tree__row:hover {
  background: #2c2c2c;
}

.file-tree__row--selected {
  background: #3a3a3a;
}

.file-tree__spacer {
  width: 14px;
  flex-shrink: 0;
}

.file-tree__name {
  overflow: hidden;
  text-overflow: ellipsis;
}

.file-tree__row-actions {
  margin-left: auto;
  display: none;
  gap: 2px;
}

.file-tree__row:hover .file-tree__row-actions {
  display: flex;
}

.file-tree__row-actions button {
  border: none;
  background: transparent;
  color: #8a8a8a;
  cursor: pointer;
  padding: 1px;
  display: flex;
  align-items: center;
}

.file-tree__row-actions button:hover {
  color: #dcddde;
}

.file-tree__input-row {
  padding: 2px 8px;
}

.file-tree__input {
  width: 100%;
  box-sizing: border-box;
  background: #1e1e1e;
  border: 1px solid #7f6df2;
  color: #dcddde;
  border-radius: 3px;
  padding: 2px 4px;
  font-size: 13px;
}

.file-tree__error {
  color: #e06c75;
  font-size: 12px;
  padding: 2px 8px;
}

.file-tree__empty {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.file-tree__open-btn {
  border: none;
  background: #7f6df2;
  color: #fff;
  border-radius: 4px;
  padding: 6px 10px;
  cursor: pointer;
}
```

- [ ] **Step 3: Verify types**

Run: `npx tsc --noEmit`
Expected: clean.

- [ ] **Step 4: Commit**

```bash
git add src/views/fileTree.ts src/views/views.css
git commit -m "views: add file tree view with lazy expansion and full CRUD"
```

---

### Task 6: main.ts wiring + E2E verification

**Files:**
- Modify: `src/main.ts`

**Interfaces:**
- Consumes: everything above.
- Produces: the running app; `?vault=memory` debug hook.

- [ ] **Step 1: Rewrite `src/main.ts`**

```ts
import './workspace/workspace.css'
import './views/views.css'
import { createWorkspace } from './workspace/workspace.ts'
import type { Vault } from './vault/vault.ts'
import { MemoryVault, basename } from './vault/vault.ts'
import { openVaultViaPicker, reopenStoredVault, getStoredVaultInfo } from './vault/fsAccess.ts'
import { createMarkdownEditorView } from './views/editor.ts'
import { createFileTreeView } from './views/fileTree.ts'

const app = document.querySelector<HTMLDivElement>('#app')!
const ws = createWorkspace(app, window.localStorage)
ws.setStatusBar('left', 'cnote workspace')

// ---- vault 装配 ----

let vault: Vault | null = null
const vaultListeners = new Set<() => void>()

function setVault(next: Vault): void {
  vault = next
  for (const cb of vaultListeners) cb()
}

const useMemoryVault = new URLSearchParams(location.search).get('vault') === 'memory'
if (useMemoryVault) {
  vault = new MemoryVault({
    'welcome.md': '# 欢迎\n\n这是内存 vault，用于无头验证。',
    'notes/a.md': '# A\n\n第一篇笔记。',
    'notes/b.md': '# B',
    'notes/sub/deep.md': '深层文件',
  })
}

function findMarkdownLeaf(path: string) {
  return ws
    .listLeaves()
    .find(
      (l) =>
        l.view.type === 'markdown' &&
        (l.view.state as { path?: string } | null)?.path === path,
    )
}

function openFile(path: string): void {
  const existing = findMarkdownLeaf(path)
  if (existing) {
    ws.setActiveLeaf(existing.id)
    return
  }
  ws.createLeaf({ type: 'markdown', title: basename(path), state: { path } })
}

// ---- 视图注册 ----

ws.registerView(
  'markdown',
  createMarkdownEditorView({
    getVault: () => vault,
    workspace: ws,
    onVaultChanged: (cb) => void vaultListeners.add(cb),
  }),
)

ws.registerView(
  'file-tree',
  createFileTreeView({
    getVault: () => vault,
    onVaultChanged: (cb) => void vaultListeners.add(cb),
    getStoredVaultName: async () => {
      if (useMemoryVault) return null
      const info = await getStoredVaultInfo().catch(() => null)
      return info?.name ?? null
    },
    openStoredVault: async () => {
      const v = await reopenStoredVault({ request: true }).catch(() => null)
      if (v) setVault(v)
      return v !== null
    },
    openNewVault: async () => {
      try {
        setVault(await openVaultViaPicker())
        return true
      } catch {
        return false // 用户取消 picker
      }
    },
    openFile,
    didRenameFile: (oldPath, newPath) => {
      const open = findMarkdownLeaf(oldPath)
      if (!open) return
      // 先建新 leaf 再关旧的：旧的若是主区最后一个 tab，先关会 no-op 留下脏 tab
      ws.createLeaf({ type: 'markdown', title: basename(newPath), state: { path: newPath } })
      ws.closeLeaf(open.id)
    },
    willDeleteFile: (path) => {
      const open = findMarkdownLeaf(path)
      if (open) ws.closeLeaf(open.id) // 若因最后一个 tab 而 no-op，编辑器的 stat 守卫兜底
    },
  }),
)

// ---- 启动 ----

// 左侧栏没有文件树 leaf 时补一个
if (!ws.listLeaves().some((l) => l.view.type === 'file-tree')) {
  ws.createLeaf({ type: 'file-tree', title: '文件' }, { region: 'left' })
}

// 已授权时静默重开上次的文件夹
if (!useMemoryVault) {
  void reopenStoredVault()
    .then((v) => {
      if (v) setVault(v)
    })
    .catch(() => {})
}
```

- [ ] **Step 2: Automated checks**

Run: `npm test && npx tsc --noEmit && npm run build && rm -rf dist`
Expected: all pass / clean / builds.

- [ ] **Step 3: Headless E2E via `?vault=memory`**

Run `npm run dev`, then with the scratch Playwright rig against `http://localhost:5183/?vault=memory` (clear localStorage first):

- File tree appears as a "文件" tab in the left sidebar; root shows `notes` (folder, chevron) before `welcome.md` (file).
- Expanding `notes` lists `sub`, `a.md`, `b.md` (lazy: `sub` contents not listed until expanded).
- Clicking `welcome.md` opens a main tab titled `welcome.md` with CM6 content `# 欢迎…`; clicking again activates the existing tab instead of opening a duplicate.
- Typing in the editor then waiting ~2 s shows `已保存 HH:MM:SS` in the status bar; closing and reopening the file shows the edited content.
- Toolbar new-file in root → inline input → `x.md` appears sorted; rename `x.md` → `y.md` (open leaf, if any, follows with a new tab); delete `y.md` with confirm → gone (open leaf closed).
- New folder `dir` → appears before files; rename folder `notes` → `n2` keeps its expanded children visible; delete `dir`.
- Invalid name (`a/b`) shows the inline error.
- Reload preserves the workspace layout; the memory vault reseeds (expected — it is session-only).
- No console errors.

- [ ] **Step 4: Manual FSA verification (real Chromium, user-driven)**

Without `?vault=memory`: "选择文件夹" opens the OS picker; after granting readwrite, the tree shows the real folder; edits appear on disk; after a reload the tree offers "重新打开 <folder>" (one click, permission prompt) or reopens silently if Chromium persisted the grant. This step is performed by the user; the assistant verifies everything it can through the memory path.

- [ ] **Step 5: Commit**

```bash
git add src/main.ts
git commit -m "wire vault, file tree, and markdown editor into the workspace"
```
