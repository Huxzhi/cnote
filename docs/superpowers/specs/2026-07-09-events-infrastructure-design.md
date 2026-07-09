# Events Infrastructure Design (Events base class + Component + Vault events)

Date: 2026-07-09

Prepares the ground for the future plugin system, Obsidian-style: every
event source shares one typed `Events` base class, and listener
lifetimes are managed by a `Component` disposer container (the
equivalent of Obsidian's `Component.registerEvent`, which is what
actually makes plugin cleanup safe).

## Scope

- `src/events.ts`: generic typed `Events<T>` base class + `Component`.
- `Workspace` migrates its two hand-rolled listener sets onto
  `Events<WorkspaceEvents>` — public `on(...)` signatures unchanged
  (still returns an unsubscribe function).
- The `Vault` interface gains events (`create` / `modify` / `delete` /
  `rename`), self-triggered by our own CRUD operations in both backends
  (no backend watch exists yet; a future watch feeds the same stream).
- The file tree drops its `didRenameFile`/`willDeleteFile` coordination
  callbacks; tree refresh and open-leaf coordination become
  vault-event-driven (tree subscribes for refresh, main.ts subscribes
  for leaf handling).

Out of scope: the plugin system itself, backend watch, event batching.

## `src/events.ts`

```ts
export class Events<T extends Record<string, (...args: any[]) => void>> {
  on<K extends keyof T>(name: K, listener: T[K]): () => void;      // 返回退订函数
  protected trigger<K extends keyof T>(name: K, ...args: Parameters<T[K]>): void;
}

export class Component {
  register(dispose: () => void): void;  // 收集退订/清理函数
  unload(): void;                       // 逆序执行全部并清空
}
```

- Typed event maps (declared as `type` aliases, not `interface`, so they
  satisfy the `Record` constraint) — event names and callback signatures
  are checked at compile time, unlike Obsidian's stringly-typed API.
- `trigger` iterates over a snapshot so listeners may unsubscribe
  themselves mid-dispatch.
- `Component.unload` runs disposers in reverse registration order.
- Usage with plugins later: `this.register(workspace.on('...', cb))`.

## Workspace migration

```ts
export type WorkspaceEvents = {
  'active-leaf-change': (leafId: string) => void;
  'layout-change': (change: LayoutChange) => void;
};
export class Workspace extends Events<WorkspaceEvents> { ... }
```

The two listener `Set`s, the `on` overloads, and `emitActiveLeaf` are
deleted; `commit`/emitters call `this.trigger(...)`. Existing tests must
pass unchanged (API-compatible).

## Vault events

```ts
export type VaultEvents = {
  create: (path: string) => void;   // 文件或文件夹创建
  modify: (path: string) => void;   // 内容写入（已存在的文件）
  delete: (path: string) => void;
  rename: (oldPath: string, newPath: string) => void;
};
```

- The `Vault` interface gains
  `on<K extends keyof VaultEvents>(name: K, listener: VaultEvents[K]): () => void`.
- Both backends extend `Events<VaultEvents>` and trigger **after** the
  operation succeeds: `write` → `create` if the file didn't exist
  (checked via `stat` in the FSA backend, map lookup in MemoryVault)
  else `modify`; `mkdir` → `create`; `rename` → `rename`; `remove` →
  `delete`.

## Event-driven wiring (fileTree / main)

- `FileTreeContext` loses `didRenameFile`/`willDeleteFile`. The tree
  subscribes to its current vault's `create`/`delete`/`rename` (ignoring
  `modify`) and refreshes the affected parent directories; its own CRUD
  paths keep their immediate refresh (double refresh is harmless). On
  vault switch the old subscriptions are disposed and re-bound (a
  `Component` instance per view, unloaded and rebuilt on vault change,
  also released in the view's `destroy`).
- `main.ts` subscribes per-vault (re-bound in `setVault`):
  - `rename(old, new)`: if a markdown leaf is open on `old` → create the
    new-path leaf, then close the old one (same order rationale as
    before).
  - `delete(path)`: close the open leaf if any. The event fires after
    removal; the editor's stat-guard already makes its destroy-flush a
    safe no-op.
- Editor unchanged (its stat-guard semantics already tolerate
  event-after-the-fact ordering).

## Testing

- `test/events.test.ts`: on/trigger/unsubscribe, multiple listeners,
  self-unsubscribe during dispatch, Component reverse-order unload and
  reusability after unload.
- `test/vault.test.ts`: event emission per operation on `MemoryVault`
  (create vs modify on write, mkdir/rename/remove events, no event on
  failed ops).
- `test/workspace.test.ts`: existing suite must pass unchanged.
- Views wiring verified manually in the browser (per the standing
  no-headless-E2E instruction).
