# Workspace Pane Engine Design (v2 — supersedes sidebar/tabstrip sections of v1)

Date: 2026-07-07

> **Superseded.** Replaced by `2026-07-08-workspace-v3-design.md`: a
> two-file rewrite (single store, unidirectional data flow) that keeps
> all v2 feature behavior and adds a public view-registry/leaf API.

## Relationship to the v1 spec

`2026-07-07-workspace-shell-design.md` scoped a simple shell: flat
`SidebarState`/`MainAreaState`, one tab strip per sidebar, no splitting. After
reviewing a real Obsidian `workspace.json`, the user asked to rebuild this as
a faithful recursive **split / tabs / leaf** pane engine — matching
Obsidian's actual data model and drag-to-split interaction — across all
three regions (`main`, `left`, `right`).

This document **replaces** the Sidebar/MainArea/state-shape portions of v1.
The v1 decisions that still hold: no UI framework, native DOM APIs, no new
npm dependencies, `localStorage` persistence, Ribbon and StatusBar as
separate decoupled components (Ribbon gains hidden-item persistence here;
StatusBar is unchanged). Document editing/rendering is still out of scope —
leaves remain placeholders.

## Scope

Build a generic, recursive pane-splitting engine:

- **Data model**: a `split`/`tabs`/`leaf` tree per region (`main`, `left`,
  `right`), matching Obsidian's real shape closely enough to reason about
  directly from its `workspace.json`.
- **Static rendering**: arbitrary nesting of splits (horizontal/vertical)
  and tab groups, each resizable, each region's outer width/collapse state
  preserved from v1.
- **Drag-to-split**: dragging a tab to an edge (top/bottom/left/right) of
  another pane creates a new split in that direction, matching Obsidian's
  drag-to-edge-with-preview-overlay behavior.
- **Tab reordering & cross-group move**: dragging a tab within its own strip
  reorders it; dragging it onto a different tab strip moves it there.
- **Ribbon hidden items**: right-click an icon to hide it; hidden state
  persists.
- All of the above round-trips through a single `localStorage` key.

## Explicit simplifications (stated up front, not silent cuts)

- **No same-direction split flattening.** Obsidian merges a new split into
  an existing split of the same direction when possible (avoiding deeply
  nested single-purpose splits). This build always wraps in a new two-child
  split. Trees get deeper with repeated same-direction splits, but render
  correctly.
- **Right-click hides immediately** — no context-menu popup with a "Hide"
  label. One click, one action.
- **No structural merge/migration on load.** A stored tree is validated for
  correct shape (right node kinds, required fields) and used as-is if valid,
  or replaced wholesale with defaults if not. Attempting a field-by-field
  merge of an arbitrary recursive tree against defaults isn't well-defined,
  unlike v1's flat-object merge.
- **Full re-render on every change.** No DOM diffing — each state change
  rebuilds the affected region's DOM subtree. Acceptable at this scale
  (a handful of panes/tabs), keeps the drag/mutation code simple to reason
  about.
- **Collapsed rail shows a flattened tab list.** When a sidebar with nested
  splits is collapsed, the rail shows every leaf across the whole tree as a
  flat icon list (not the nested structure) — clicking one expands and
  activates it. This matches the practical effect of Obsidian's collapse.

## Multiple Workspaces (named layouts)

Matches Obsidian's real outer shape: the single `localStorage` key now holds
every named layout, not just one.

```ts
export interface StoredWorkspace {
  main: RegionState;
  left: RegionState;
  right: RegionState;
  ribbon: RibbonState; // hidden-item flags are per-workspace, like Obsidian
  mtime: number;
}

export interface RootState {
  workspaces: Record<string, StoredWorkspace>;
  active: string;
}
```

Pure functions in `state.ts` (same testing approach as everything else):

- `getActiveWorkspace(root)` — `root.workspaces[root.active]`.
- `switchWorkspace(root, name)` — returns a new `RootState` with `active`
  changed; throws if `name` isn't a key in `workspaces` (a UI-level bug, not
  a user-facing error path — the switcher only ever offers existing names).
- `createWorkspace(root, name)` — adds a fresh-default-layout workspace under
  `name` and switches `active` to it; throws on empty/duplicate name (the UI
  validates before calling, showing an inline error instead of throwing).
- `deleteWorkspace(root, name)` — removes `name`; if it was `active`, moves
  `active` to another remaining workspace (first key alphabetically); throws
  if `name` is the only workspace (the UI disables the delete button in that
  case instead of calling this).

Basic-tier UI only: list, switch, create, delete. No rename, no manual
"save current layout" action (every change persists automatically, same as
the rest of this design) — matching the scope the user chose over full
Obsidian parity (rename + explicit save).

### `WorkspaceSwitcher.ts`

A small popover, opened by a ribbon icon (`id: 'workspaces'`, mirroring
Obsidian's real `workspaces:Manage workspace layouts` command):

- Lists every workspace name as a clickable row; clicking switches to it.
- Each row has a delete button, disabled when only one workspace remains.
- A text input + "New" button creates a workspace under the typed name
  (inline validation error for empty/duplicate names, not a thrown
  exception reaching the user).
- Closes on an outside click or after switching/creating.

### What rebuilds on switch, and what doesn't

`Ribbon` is global, code-defined, and lives for the app's lifetime — the
*set* of icons never changes on a workspace switch. Only which icons are
hidden is per-workspace, so `Ribbon` gains a `setHiddenItems(map)` method
that re-applies each button's `hidden` attribute from a new map, instead of
being torn down. `StatusBar` isn't part of `workspace.json` in real Obsidian
either — it's untouched by workspace switches.

`left`/`main`/`right` `Region` instances, by contrast, own an entire
workspace-specific pane tree — on switch, all three are destroyed and
rebuilt from the newly active workspace's state via `oldEl.replaceWith(newEl)`,
consistent with this design's "full re-render, no diffing" principle
applied at the top level, not just within one region's tree.

## Data Model

```ts
export type Direction = 'horizontal' | 'vertical';
export type Edge = 'top' | 'bottom' | 'left' | 'right';

export interface LeafState {
  type: string; // this build only uses 'placeholder'
  state: { title: string };
}

export interface LeafNode {
  id: string;
  type: 'leaf';
  state: LeafState;
}

export interface TabsNode {
  id: string;
  type: 'tabs';
  children: LeafNode[];
  activeId: string;
}

export interface SplitNode {
  id: string;
  type: 'split';
  direction: Direction;
  children: PaneNode[];
  sizes: number[]; // fractional, same length as children, sums to 1
}

export type PaneNode = SplitNode | TabsNode;

export interface RegionState {
  root: PaneNode;
  width: number; // px; meaningful for left/right only
  collapsed: boolean; // meaningful for left/right only
}

export interface RibbonState {
  hiddenItems: Record<string, boolean>;
}
```

`RegionState`/`RibbonState` compose into `StoredWorkspace` (see "Multiple
Workspaces" above) rather than a standalone top-level state type — there is
no single-layout `WorkspaceState`; everything lives inside a named entry of
`RootState.workspaces`.

`main`'s `width`/`collapsed` fields exist for type uniformity but are never
read by rendering code (main fills remaining grid space and never
collapses).

## Pure Tree Operations (`paneModel.ts` — heavily unit-tested)

- `createLeaf(title)`, `createTabs(leaves)`, `createSplit(direction, children)`
  — constructors, IDs via `crypto.randomUUID()`.
- `findTabsNode(root, tabsId)`, `findLeafOwner(root, leafId)` — lookups.
- `collectLeaves(root)` — flattens every leaf in a tree, used for the
  collapsed rail.
- `removeLeaf(root, leafId)` — removes a leaf; if its tabs node becomes
  empty, the tabs node is pruned from its parent split; if a split is left
  with one child, the split is replaced by that child. Returns `null` if the
  whole tree becomes empty. Sizes are renormalized after pruning.
- `insertLeafIntoTabs(root, tabsId, leaf, index)` — inserts a leaf into an
  existing tabs node at a position (drag-to-center or reorder target).
- `splitTabs(root, targetTabsId, edge, leaf)` — replaces a tabs node with a
  new 2-child split (direction from the edge) containing the original tabs
  node and a new tabs node wrapping the moved leaf, ordered by edge.
- `reorderTab(root, tabsId, leafId, toIndex)` — moves a leaf within its own
  tabs node's children array.
- `resizeSplit(root, splitId, sizes)` — replaces a split's `sizes` array.

All of these are pure (no DOM), which is what makes them practical to cover
with `node --test` — the same pattern validated for v1's `state.ts`.

## Rendering (`PaneTree.ts`)

One class renders a `PaneNode` subtree recursively into a container
element:

- **Split node**: a flex container (`flex-direction: row` for horizontal,
  `column` for vertical), one child element per `children[i]` sized by
  `sizes[i]` (as a `flex-basis` percentage), with a drag handle between
  adjacent children that adjusts both neighbors' sizes (clamped to a
  `MIN_PANE_FRACTION = 0.1` floor so a pane can't be squeezed to nothing)
  and calls back up with the new `sizes` array.
- **Tabs node**: a tab strip (one button per leaf, each `draggable=true`,
  each with a close button, plus an "+" add-placeholder-tab button) and a
  content pane showing the active leaf's placeholder text.

**Drag-to-split** (content pane as drop target): on `dragover`, if the drag
carries a leaf payload, compute which of 5 zones (top/bottom/left/right 25%
bands, or center) the pointer is in, show a semi-transparent overlay over
that zone. On `drop`: center → `insertLeafIntoTabs` into this tabs node;
edge → `removeLeaf` from the source tabs node then `splitTabs` at this
target with that edge.

**Tab reorder / cross-group move** (tab strip as drop target): on
`dragover`, compute an insertion index from pointer X vs. each tab button's
midpoint, show a thin insertion-line indicator. On `drop`: same tabs node →
`reorderTab`; different tabs node → `removeLeaf` from source then
`insertLeafIntoTabs` at the computed index in this target.

Every mutation calls a single `onTreeChange(newRoot: PaneNode)` callback
that bubbles to `Region`, which updates `RegionState.root` and persists.

## Region (`Region.ts`)

Wraps one `PaneTree` for a named region (`main` | `left` | `right`):

- `left`/`right`: adds an outer collapse toggle (rail shows
  `collectLeaves(root)` as a flat icon list; clicking one expands + focuses
  it) and an outer resize handle (drag to change `RegionState.width`,
  clamped to `[SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH]` = `[200, 600]`, same
  as v1).
- `main`: no collapse, no outer resize handle — fills the remaining grid
  column.

## Ribbon (extended)

Unchanged `addIcon`/`removeIcon` registry API. Each icon button additionally
listens for `contextmenu`: `preventDefault()`, flip a local hidden flag,
toggle the button's `hidden` attribute, and call
`onVisibilityChange(id, hidden)` so `Workspace` can persist it into the
active workspace's `ribbon.hiddenItems`. Initial hidden state for each icon
comes from that same map, passed in at construction, and is refreshed via
`setHiddenItems()` on workspace switch (see "Multiple Workspaces"). One of
the registered icons (`id: 'workspaces'`) opens the `WorkspaceSwitcher`
popover.

## Persistence

Single `localStorage` key `cnote:workspace` (unchanged from v1), now holding
a `RootState` (all named workspaces, see "Multiple Workspaces"). `loadState`
validates the parsed JSON's shape recursively (`isRootState`,
`isStoredWorkspace`, `isPaneNode`, etc.) and returns it as-is if valid, or a
fresh `structuredClone(DEFAULT_ROOT_STATE)` if missing/corrupt/invalid — no
partial merge (see Simplifications). `saveState` writes the whole
`RootState` (every workspace, not just the active one), wrapped in
`try/catch` for quota/privacy-mode failures, same as v1. Before each save,
the active workspace's `mtime` is set to `Date.now()`.

## Verification

Same manual-via-`npm run dev` approach as v1 for anything DOM/drag-related
— no jsdom or browser-based test runner introduced. `paneModel.ts` gets full
`node --test` coverage since it's pure logic. This session additionally
uses a temporary, non-project-dependency Playwright + headless Chromium
install (in the scratch directory, outside the repo) to screenshot each
phase and check the browser console for errors — this is a verification aid
for this session, not a dependency added to `cnote`.

## Out of Scope (unchanged from v1, plus new items)

- Real document editing/rendering (still deferred).
- Same-direction split flattening (see Simplifications).
- Context-menu popups (right-click is a direct toggle).
- Workspace rename and explicit "save current layout" actions — only
  list/switch/create/delete, with always-on auto-persist (see "Multiple
  Workspaces").
