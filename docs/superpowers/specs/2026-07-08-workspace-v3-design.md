# Workspace v3 Design: Two-File Rewrite with a Public Leaf API

Date: 2026-07-08

> Supersedes `2026-07-07-workspace-pane-engine-design.md` (v2) and the
> remaining parts of `2026-07-07-workspace-shell-design.md` (v1). All v2
> feature behavior is preserved; the implementation is rewritten from
> scratch.

## Why rewrite

The v2 code grew file-by-file in implementation order rather than by
responsibility:

1. **State is scattered.** Each `Region` owns a `PaneTree` with its own
   independent tree. Cross-region drag only works through a static
   instance registry that reaches into other instances' state — a patch,
   not an architecture.
2. **`PaneTree` is a god class** (~450 lines): rendering, drag-to-split,
   tab reorder, resize, and tree mutation all live in it.
3. **Mixed responsibilities per file**: `state.ts` holds types +
   validation + persistence + workspace CRUD; `Workspace.ts` injects a
   button directly into another component's DOM.
4. **No public API.** External code (the future editor sub-project)
   cannot create or switch leaves.

All existing files under `src/workspace/` and both test files are
deleted and rewritten.

## Scope

Full feature parity with v2, plus a public API:

- Left / main / right regions; recursive split/tabs/leaf panes.
- Tab drag: split-on-edge-drop, reorder within a strip, move across
  groups and across regions.
- Sidebar collapse (fully hidden; left toggle in the ribbon, right
  toggle on main's right edge) and drag-resize (clamped 200–600px).
- Ribbon with right-click-to-hide icons, persisted per workspace.
- Status bar floating at the bottom-right corner.
- Multiple named workspaces (list / switch / create / delete).
- localStorage persistence of everything above.
- **New:** view-type registry, `createLeaf`, `setActiveLeaf`,
  `closeLeaf`, `setLeafTitle`, events.

## File structure and data flow

```
src/workspace/
  workspace.ts     ← pure logic: tree model + store + persistence + public API
  views.ts         ← DOM rendering: shell / regions / pane recursion /
                     ribbon / status bar / switcher
  drag.ts          ← drag interactions: tab drag-and-drop (split / reorder /
                     cross-group move) + pointer drags (split handles,
                     sidebar resize)  [split out of views.ts post-hoc at
                     the user's request]
  workspace.css
test/
  workspace.test.ts ← node --test coverage of workspace.ts's pure logic
```

- `workspace.ts` contains no DOM manipulation. Internally ordered in
  three labeled sections: tree model (pure functions) → persistence →
  `Workspace` class (store + API).
- `views.ts` does exactly two things: render state → DOM, and translate
  user gestures → `Workspace` method calls. It holds no layout state of
  its own. Drag gestures are delegated to `drag.ts`, which likewise only
  translates gestures into `Workspace` calls.
- **Unidirectional data flow.** Every mutation — tab click, drag drop,
  collapse, external `createLeaf` — goes through a `Workspace` method,
  which updates the single `RootState`, persists, and notifies the view
  layer to re-render. All three regions share one state tree, so
  cross-region drag needs no cross-instance registry.
- Rendering is a full rebuild of the layout DOM on every change (no
  diffing), same as v2 — except view-instance elements, which are cached
  and re-attached (see lifecycle below).

## Public API

```ts
import { createWorkspace } from './workspace/workspace.ts'
const ws = createWorkspace(containerEl, localStorage)

// —— view registry ——
ws.registerView('markdown', (leaf: LeafHandle) => ({
  el: HTMLElement,                  // view root; the workspace mounts it
  setState?(state: unknown): void,  // restore / update content state
  getState?(): unknown,             // called at persistence time
  destroy?(): void,                 // called when the leaf closes
}))

// —— leaf operations ——
const leafId = ws.createLeaf(
  { type: 'markdown', title: 'a.md', state: { file: 'a.md' } },
  target?,   // undefined → active tabs group in main region
             // { region: 'left' | 'right' | 'main' }
             // { split: 'top' | 'bottom' | 'left' | 'right' }  (splits the
             //   main region's active tabs group toward that edge)
)
ws.setActiveLeaf(leafId)  // activates its tab; expands its sidebar if collapsed
ws.closeLeaf(leafId)
ws.setLeafTitle(leafId, 'new title')

// —— events ——
const off = ws.on('active-leaf-change', (leafId: string) => {})
ws.on('layout-change', () => {})
// both return an unsubscribe function

// —— container features, also public ——
ws.toggleSidebar('left' | 'right')
ws.setStatusBar('left' | 'right', text)  // status bar text is ephemeral
                                         // Workspace state; views render it
```

Details:

- `LeafHandle` (the factory's argument) exposes only
  `{ id, getTitle(), setTitle(title) }`. Views never touch the tree.
- A built-in `'placeholder'` view type renders "占位内容区" text. The
  default layout's leaves (Files / Search / Untitled / Outline /
  Backlinks) use it, and it is also the fallback for any leaf whose
  `type` has no registered factory at render time.
- `createLeaf` returns the `leafId` string. The caller already has its
  view instance from its own factory; no heavier return value is needed.
- "Active tabs group" of a region: the workspace keeps an ephemeral
  (not persisted) `lastActiveTabs: Record<region, tabsId | null>`,
  updated whenever a tab in that region is activated or a leaf is
  created there; if unset or stale it falls back to the region's first
  tabs group in depth-first order.
- `createLeaf` with `{ region }` appends to that region's active tabs
  group. `{ split }` splits the **main** region's active tabs group.
- `registerView` must be called before the restored layout first renders
  that type, otherwise the leaf shows the placeholder until the next
  re-render after registration. Re-registering an existing type throws.

## Data model

Same shape as v2 except the leaf payload aligns with the view registry:

```ts
type Direction = 'horizontal' | 'vertical'
type Edge = 'top' | 'bottom' | 'left' | 'right'

interface LeafNode  { id: string; type: 'leaf';
                      view: { type: string; title: string; state: unknown } }
interface TabsNode  { id: string; type: 'tabs'; children: LeafNode[]; activeId: string }
interface SplitNode { id: string; type: 'split'; direction: Direction;
                      children: PaneNode[]; sizes: number[] }
type PaneNode = SplitNode | TabsNode

interface RegionState   { root: PaneNode; width: number; collapsed: boolean }
interface RibbonState   { hiddenItems: Record<string, boolean> }
interface StoredWorkspace { main: RegionState; left: RegionState; right: RegionState;
                            ribbon: RibbonState; mtime: number }
interface RootState     { workspaces: Record<string, StoredWorkspace>; active: string }
```

Tree operations remain pure functions (create / find / remove / insert /
split / reorder / resize / activate), carried over from v2 with the leaf
payload renamed to `view`. Rules preserved from v2: pruning empties and
collapsing single-child splits on removal, size renormalization, the
whole-tree-empty case is rejected (closing the last leaf of a region is
a no-op), no same-direction split flattening.

## View instance lifecycle

The biggest behavioral difference from v2:

- `Workspace` holds `Map<leafId, ViewInstance>`. Instances are created
  **lazily**: the first time a leaf is rendered as its group's active
  tab, the factory runs, then `setState(leaf.view.state)` if defined.
- Layout re-renders rebuild all layout DOM, but each view instance's
  `el` is **cached and re-attached** (`appendChild` of the same element),
  never rebuilt. Editor state (cursor, scroll) survives tab switches and
  splits.
- `closeLeaf` / closing a tab → `destroy()` is called, the map entry
  removed.
- Switching workspaces → all current view instances are destroyed; the
  new workspace's instances are created lazily as its leaves render.
- Reload: layout is restored from localStorage; each leaf carries
  `{type, title, state}`, and its factory + `setState` run when it first
  renders.

## Persistence

- Key `cnote:workspace`, storing the whole `RootState`. Same
  validate-or-reset-to-default loading as v2 (invalid JSON or shape →
  full default layout, silently).
- Saves on every store mutation. Before serializing, `getState()` is
  called on every **instantiated** view to refresh its leaf's
  `view.state`; uninstantiated leaves keep their stored value.
- `mtime` on the active workspace is bumped on each save.

## Interactions (unchanged behavior, new home)

All v2 interaction behavior moves into `views.ts` and commits through
the store:

- Drag a tab onto a pane's content edge (25% bands) → split with
  overlay preview; onto the center 50% → move into that group. Drag onto
  a tab strip → insertion-line reorder / cross-group move.
- Native HTML5 drag-and-drop, custom MIME `application/x-cnote-leaf`
  carrying `{leafId}` (source group is derivable from the single tree —
  the payload no longer needs `sourceTabsId`).
- Split resize via pointer events with listeners on `document` (the
  handle is destroyed by re-render mid-drag); min pane fraction 0.1.
- Sidebar resize clamped 200–600px; collapse hides the region entirely
  (width 0). Left toggle is a ribbon icon; right toggle sits at the far
  right of the tab strip of the main region's visually top-right tabs
  group (horizontal splits: last child; vertical: first child), matching
  Obsidian. Chrome buttons use the lucide icon library (runtime
  dependency added at the user's request): PanelLeftOpen/Close,
  PanelRightOpen/Close, Layers.
- Outer layout is flex; the status bar is absolutely positioned
  bottom-right with `width: auto`.
- Ribbon icons hide on right-click, persisted in the active workspace's
  `ribbon.hiddenItems`.
- Workspace switcher popover: list / switch / create / delete, delete
  disabled for the last workspace, outside-click closes.

## Testing

- `test/workspace.test.ts` (`node --test`, no new dependencies): tree
  operations, persistence round-trip and validation fallback,
  `createLeaf` placement semantics (default / region / split),
  `setActiveLeaf` / `closeLeaf` state effects, `setLeafTitle`, event
  emission (`active-leaf-change`, `layout-change`), view registry rules
  (duplicate registration throws; unknown type falls back to
  placeholder), `getState()` harvesting at save time. DOM-free: the
  `Workspace` class (exported alongside `createWorkspace`) takes only a
  storage object, so tests run `new Workspace(memoryStorage)` in Node
  with no container; `createWorkspace(container, storage)` is the
  convenience entry that additionally mounts the views. View instances
  in tests use plain objects with a fake `el` — nothing dereferences
  DOM APIs until views render.
- DOM/drag interactions are verified manually via `npm run dev`
  (optionally with the throwaway Playwright rig in the session scratch
  directory, which is not a project dependency).

## Out of scope

- Real editor/renderer views (the editor sub-project supplies them via
  `registerView`).
- Workspace rename, explicit save-layout command, context menus,
  same-direction split flattening, leaf pinning, drag-out-to-window.
