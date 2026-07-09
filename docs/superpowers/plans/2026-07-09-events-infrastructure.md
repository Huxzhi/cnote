# Events Infrastructure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A typed `Events` base class + `Component` disposer container (plugin-system groundwork), with `Workspace` migrated onto it, `Vault` gaining self-triggered CRUD events, and the file tree / main.ts leaf coordination rewired to be event-driven.

**Architecture:** `src/events.ts` hosts the generic infrastructure. `Workspace` and both vault backends extend `Events<...>` with typed event maps (type aliases, not interfaces — interfaces lack implicit index signatures and fail the `Record` constraint). Backends trigger events only after an operation succeeds. Consumers (file tree, main.ts) subscribe per-vault and re-bind on vault switch via `Component`.

**Tech Stack:** No new dependencies. `node --test` for events/vault/workspace logic; views verified manually in the browser (standing no-headless-E2E instruction).

Reference spec: `docs/superpowers/specs/2026-07-09-events-infrastructure-design.md`

## Global Constraints

- `Workspace`'s public `on(...)` behavior is unchanged: same event names, same callback signatures, still returns an unsubscribe function. The existing workspace test suite must pass **unchanged**.
- `trigger` is `protected`; only the event source itself may emit.
- Event maps are `type` aliases. `trigger` iterates a snapshot (listeners may unsubscribe themselves mid-dispatch). `Component.unload` runs disposers in reverse registration order and leaves the instance reusable.
- Vault events fire **after** the operation succeeds; failed operations emit nothing. `write` → `create` if the file didn't exist, else `modify`; `mkdir` → `create`; `rename` → `rename`; `remove` → `delete` (one event for the removed path, not per descendant). The FSA folder-rename (copy+delete) additionally emits the copies' `create`s and the old folder's `delete` — accepted artifact, harmless to consumers.

---

### Task 1: `src/events.ts` — Events + Component

**Files:**
- Create: `src/events.ts`
- Create: `test/events.test.ts`

**Interfaces:**
- Produces: `class Events<T extends Record<string, (...args: any[]) => void>>` with `on<K extends keyof T>(name: K, listener: T[K]): () => void` and `protected trigger<K extends keyof T>(name: K, ...args: Parameters<T[K]>): void`; `class Component` with `register(dispose: () => void): void` and `unload(): void`. Tasks 2–4 consume.

- [ ] **Step 1: Write the failing tests**

Create `test/events.test.ts`:

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Events, Component } from '../src/events.ts';

class TestEvents extends Events {
  fire(n) { this.trigger('ping', n); }
  fireOther() { this.trigger('other'); }
}

test('on/trigger delivers arguments to all listeners of that event only', () => {
  const ev = new TestEvents();
  const got = [];
  ev.on('ping', (n) => got.push(['a', n]));
  ev.on('ping', (n) => got.push(['b', n]));
  ev.on('other', () => got.push(['other']));
  ev.fire(7);
  assert.deepEqual(got, [['a', 7], ['b', 7]]);
});

test('unsubscribe stops delivery; triggering with no listeners is a no-op', () => {
  const ev = new TestEvents();
  let count = 0;
  const off = ev.on('ping', () => { count += 1; });
  ev.fire(1);
  off();
  ev.fire(2);
  assert.equal(count, 1);
  ev.fireOther(); // 无监听器，不抛错
});

test('a listener may unsubscribe itself during dispatch without breaking others', () => {
  const ev = new TestEvents();
  const got = [];
  const offA = ev.on('ping', () => { got.push('a'); offA(); });
  ev.on('ping', () => got.push('b'));
  ev.fire(0);
  ev.fire(0);
  assert.deepEqual(got, ['a', 'b', 'b']);
});

test('Component unloads disposers in reverse order and is reusable', () => {
  const c = new Component();
  const order = [];
  c.register(() => order.push(1));
  c.register(() => order.push(2));
  c.unload();
  assert.deepEqual(order, [2, 1]);
  c.unload(); // 已清空，无副作用
  assert.deepEqual(order, [2, 1]);
  c.register(() => order.push(3));
  c.unload();
  assert.deepEqual(order, [2, 1, 3]);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test test/events.test.ts` — FAIL (module not found).

- [ ] **Step 3: Implement `src/events.ts`**

```ts
// =====================================================================
// 事件基础设施 — 类型化事件基类与生命周期容器（插件系统的地基）。
// =====================================================================

// 事件表请用 type 别名声明（interface 没有隐式索引签名，不满足 Record 约束）。
export class Events<T extends Record<string, (...args: any[]) => void>> {
  private listeners = new Map<keyof T, Set<T[keyof T]>>();

  /** 订阅；返回退订函数 */
  on<K extends keyof T>(name: K, listener: T[K]): () => void {
    let set = this.listeners.get(name);
    if (!set) {
      set = new Set();
      this.listeners.set(name, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }

  /** 派发；对快照迭代，监听器可在回调中安全退订自己 */
  protected trigger<K extends keyof T>(name: K, ...args: Parameters<T[K]>): void {
    const set = this.listeners.get(name);
    if (!set) return;
    for (const listener of [...set]) {
      (listener as (...a: Parameters<T[K]>) => void)(...args);
    }
  }
}

// 退订/清理函数的生命周期容器：unload 时逆序执行并清空，可复用。
// 将来插件继承它，this.register(events.on(...)) 即可在卸载时自动清理。
export class Component {
  private disposers: Array<() => void> = [];

  register(dispose: () => void): void {
    this.disposers.push(dispose);
  }

  unload(): void {
    const toRun = this.disposers.splice(0).reverse();
    for (const dispose of toRun) dispose();
  }
}
```

- [ ] **Step 4: Run to verify pass**

Run: `node --test test/events.test.ts` — 4 pass. `npx tsc --noEmit` clean.

- [ ] **Step 5: Commit**

```bash
git add src/events.ts test/events.test.ts
git commit -m "events: add typed Events base class and Component disposer container"
```

---

### Task 2: Workspace migrates onto Events

**Files:**
- Modify: `src/workspace/workspace.ts`

**Interfaces:**
- Produces: `export type WorkspaceEvents = { 'active-leaf-change': (leafId: string) => void; 'layout-change': (change: LayoutChange) => void }`; `class Workspace extends Events<WorkspaceEvents>`. Public `on` behavior unchanged. The existing test suite passes **unchanged** — that is this task's acceptance test.

- [ ] **Step 1: Migrate**

In `src/workspace/workspace.ts`:

1. Add to the imports at the top: `import { Events } from '../events.ts';`
2. After the `LayoutChange` interface, add:

```ts
export type WorkspaceEvents = {
  'active-leaf-change': (leafId: string) => void;
  'layout-change': (change: LayoutChange) => void;
};
```

3. Change the class declaration to `export class Workspace extends Events<WorkspaceEvents> {` and add `super();` as the first line of the constructor.
4. Delete the `activeLeafListeners` and `layoutListeners` fields, the entire `on(...)` overload block, and `emitActiveLeaf`.
5. Replace every `this.emitActiveLeaf(x)` call (in `createLeaf`, `setActiveLeaf`, `addPlaceholderLeaf`, `moveLeaf`, `splitLeaf`) with `this.trigger('active-leaf-change', x)`.
6. In `commit`, replace the listener loop with `this.trigger('layout-change', change);`.

- [ ] **Step 2: Verify**

Run: `npm test && npx tsc --noEmit`
Expected: all suites pass **without touching any test file**; types clean.

- [ ] **Step 3: Commit**

```bash
git add src/workspace/workspace.ts
git commit -m "workspace: migrate events onto the shared Events base class"
```

---

### Task 3: Vault events

**Files:**
- Modify: `src/vault/vault.ts`
- Modify: `src/vault/fsAccess.ts`
- Modify: `test/vault.test.ts`

**Interfaces:**
- Produces: `export type VaultEvents = { create: (path: string) => void; modify: (path: string) => void; delete: (path: string) => void; rename: (oldPath: string, newPath: string) => void }`; the `Vault` interface gains `on<K extends keyof VaultEvents>(name: K, listener: VaultEvents[K]): () => void`; both backends extend `Events<VaultEvents>` and emit per the Global Constraints table. Task 4 consumes.

- [ ] **Step 1: Append the failing test to `test/vault.test.ts`**

```ts
test('MemoryVault emits create/modify/delete/rename after successful ops only', async () => {
  const v = new MemoryVault({ 'a.md': 'A' });
  const events = [];
  v.on('create', (p) => events.push(['create', p]));
  v.on('modify', (p) => events.push(['modify', p]));
  v.on('delete', (p) => events.push(['delete', p]));
  v.on('rename', (o, n) => events.push(['rename', o, n]));

  await v.write('b.md', 'new');       // 不存在 → create
  await v.write('a.md', 'changed');   // 已存在 → modify
  await v.mkdir('dir');               // create
  await v.rename('b.md', 'dir/b.md'); // rename
  await v.remove('a.md');             // delete
  await v.remove('dir');              // 递归删除只发一条（文件夹本身）
  assert.deepEqual(events, [
    ['create', 'b.md'],
    ['modify', 'a.md'],
    ['create', 'dir'],
    ['rename', 'b.md', 'dir/b.md'],
    ['delete', 'a.md'],
    ['delete', 'dir'],
  ]);

  // 失败的操作不发事件
  await assert.rejects(v.remove('ghost'));
  await assert.rejects(v.rename('ghost', 'x.md'));
  assert.equal(events.length, 6);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test test/vault.test.ts` — FAIL (`v.on` is not a function).

- [ ] **Step 3: Implement in `src/vault/vault.ts`**

1. Add at the top: `import { Events } from '../events.ts';`
2. After the `VaultCapabilities` interface add:

```ts
export type VaultEvents = {
  /** 文件或文件夹创建 */
  create: (path: string) => void;
  /** 已存在文件的内容写入 */
  modify: (path: string) => void;
  delete: (path: string) => void;
  rename: (oldPath: string, newPath: string) => void;
};
```

3. Add to the `Vault` interface (after `capabilities`):

```ts
  /** 订阅文件事件；操作成功后触发。返回退订函数 */
  on<K extends keyof VaultEvents>(name: K, listener: VaultEvents[K]): () => void;
```

4. `MemoryVault`: declare as `export class MemoryVault extends Events<VaultEvents> implements Vault {`, add `super();` as the first line of the constructor (before the seed loop). Then add triggers:
   - `write`: capture `const existed = this.files.has(path);` before the validation checks; after `this.files.set(...)` add `this.trigger(existed ? 'modify' : 'create', path);`
   - `mkdir`: after `this.folders.add(path);` add `this.trigger('create', path);`
   - `rename`: in the file branch, before `return`, add `this.trigger('rename', oldPath, newPath);`; same in the folder branch before its `return`.
   - `remove`: the file branch becomes:

```ts
    if (this.files.delete(path)) {
      this.trigger('delete', path);
      return;
    }
```

   and in the folder branch add `this.trigger('delete', path);` before its `return`.

- [ ] **Step 4: Implement in `src/vault/fsAccess.ts`**

1. Extend the vault import: `import type { Vault, VaultCapabilities, VaultEntry, FileStat, VaultEvents } from './vault.ts';` and add `import { Events } from '../events.ts';`
2. Declare `class FsAccessVault extends Events<VaultEvents> implements Vault {` and add `super();` as the first line of its constructor.
3. Triggers, each after the operation succeeds:
   - `write`: before creating the writable, capture `const existed = (await this.stat(path)) !== null;`; after `await writable.close();` add `this.trigger(existed ? 'modify' : 'create', path);`
   - `mkdir`: after `getDirectoryHandle(..., { create: true })` add `this.trigger('create', path);`
   - `rename`: in the file branch after `await fh.move(...)` add `this.trigger('rename', oldPath, newPath);` and in the folder branch after `await this.remove(oldPath);` add the same trigger.
   - `remove`: after `removeEntry` add `this.trigger('delete', path);`

- [ ] **Step 5: Verify**

Run: `npm test && npx tsc --noEmit`
Expected: vault suite now 9 pass; everything else unchanged; types clean.

- [ ] **Step 6: Commit**

```bash
git add src/vault/vault.ts src/vault/fsAccess.ts test/vault.test.ts
git commit -m "vault: emit typed create/modify/delete/rename events from both backends"
```

---

### Task 4: Event-driven wiring (fileTree + main)

**Files:**
- Modify: `src/views/fileTree.ts`
- Modify: `src/main.ts`

**Interfaces:**
- `FileTreeContext` **loses** `didRenameFile` and `willDeleteFile`. No other public surface changes.

- [ ] **Step 1: Rewire `src/views/fileTree.ts`**

1. Add `import { Component } from '../events.ts';`
2. Remove `didRenameFile` and `willDeleteFile` from `FileTreeContext` (both the declarations and their call sites: the `ctx.didRenameFile(...)` call in `confirmInput` and the `ctx.willDeleteFile(...)` call in `handleDelete`).
3. Inside the factory closure (next to the other state), add per-vault subscriptions:

```ts
    const vaultSubs = new Component();

    function bindVaultEvents(): void {
      vaultSubs.unload();
      const vault = ctx.getVault();
      if (!vault) return;
      const refreshParent = (path: string) => void refreshDirs([dirname(path)]);
      vaultSubs.register(vault.on('create', refreshParent));
      vaultSubs.register(vault.on('delete', refreshParent));
      vaultSubs.register(
        vault.on('rename', (oldPath, newPath) => void refreshDirs([dirname(oldPath), dirname(newPath)])),
      );
    }

    // 只刷新受影响、且当前已在展示的目录层
    async function refreshDirs(dirs: string[]): Promise<void> {
      const vault = ctx.getVault();
      if (!vault) return;
      for (const dir of new Set(dirs)) {
        if (dir === '' || children.has(dir)) {
          try {
            await listDir(dir);
          } catch {
            children.delete(dir);
            expanded.delete(dir);
          }
        }
      }
      render();
    }
```

4. Change the vault-change subscription to also re-bind:

```ts
    ctx.onVaultChanged(() => {
      bindVaultEvents();
      void refreshAll();
    });
```

5. At the bottom of the factory, before `void refreshAll();`, add `bindVaultEvents();`, and change the returned `destroy` to:

```ts
      destroy() {
        vaultSubs.unload();
      },
```

- [ ] **Step 2: Rewire `src/main.ts`**

1. Add `import { Component } from './events.ts'`.
2. Add app-level per-vault leaf coordination and hook it into vault setup:

```ts
const appVaultSubs = new Component()

function bindVaultForLeaves(v: Vault): void {
  appVaultSubs.unload()
  appVaultSubs.register(
    v.on('rename', (oldPath, newPath) => {
      const open = findMarkdownLeaf(oldPath)
      if (!open) return
      // 先建新 leaf 再关旧的：旧的若是主区最后一个 tab，先关会 no-op 留下脏 tab
      ws.createLeaf({ type: 'markdown', title: basename(newPath), state: { path: newPath } })
      ws.closeLeaf(open.id)
    }),
  )
  appVaultSubs.register(
    v.on('delete', (path) => {
      const open = findMarkdownLeaf(path)
      if (open) ws.closeLeaf(open.id) // 事件在删除之后：编辑器的 stat 守卫让冲刷安全落空
    }),
  )
}
```

3. In `setVault`, call `bindVaultForLeaves(next)` right after `vault = next`.
4. In the `useMemoryVault` branch, after constructing the `MemoryVault`, call `bindVaultForLeaves(vault)`.
5. Delete the `didRenameFile` and `willDeleteFile` properties from the `createFileTreeView({...})` context object.

- [ ] **Step 3: Automated checks**

Run: `npm test && npx tsc --noEmit && npm run build && rm -rf dist`
Expected: all pass / clean / builds (chunk-size warning from CM6 is expected).

- [ ] **Step 4: Manual browser verification (user-driven; no headless E2E)**

With the dev server (`?vault=memory` or a real folder):
- Rename an **open** file in the tree → its tab follows to the new name/path, content intact.
- Delete an **open** file → its tab closes (sole-tab case: tab stays but no resurrection of the file after ~2 s).
- Create/rename/delete files and folders → the tree updates (now driven by vault events; toolbar CRUD still refreshes immediately).
- Switch vaults via the FolderOpen toolbar button → old subscriptions don't fire anymore (no ghost refreshes/errors in console).

- [ ] **Step 5: Commit**

```bash
git add src/views/fileTree.ts src/main.ts
git commit -m "wire file tree and leaf coordination through vault events"
```
