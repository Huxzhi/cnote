# Workspace Shell Design

Date: 2026-07-07

> **Superseded in part.** The Sidebar/MainArea/state-shape sections of this
> document were replaced by
> `2026-07-07-workspace-pane-engine-design.md` after reviewing a real
> Obsidian `workspace.json`. The Ribbon and StatusBar decisions here still
> hold (Ribbon is extended, not replaced, in the v2 doc).

## Scope

Build an Obsidian-like **workspace shell** in the browser: ribbon, collapsible
and resizable left/right sidebars, a bottom status bar, and a main tab-strip
skeleton — all with layout state persisted across reloads.

This is the first of two sub-projects. **Document editing and rendering
(the actual multi-document Markdown editor/renderer) is explicitly out of
scope here** and will be designed and built separately, plugging into the
`MainArea` placeholder this shell provides.

## Tech Stack

- Existing Vite + TypeScript scaffold, no UI framework.
- Plain DOM APIs (`document.createElement`, event listeners) written in TS
  for type safety.
- No new dependencies.
- No test framework exists in the project; verification for this stage is
  manual via `vite dev` (see "Verification" below).

## Architecture

CSS Grid layout, six regions:

```
┌────┬──────────┬─────────────────┬──────────┐
│    │  left    │      main       │  right   │
│ ribbon │sidebar│ (tabstrip+content)│ sidebar │
│    │          │                 │          │
├────┴──────────┴─────────────────┴──────────┤
│              statusbar (full width)          │
└──────────────────────────────────────────────┘
```

The ribbon is a fixed-width vertical strip spanning full height (including
past the status bar row, `grid-row: span 2`). The status bar spans the
remaining three columns (left sidebar, main, right sidebar).

### Components (`src/workspace/`)

- **`Workspace.ts`** — root controller. Builds the grid container, instantiates
  all child components, owns the top-level `WorkspaceState`, and schedules
  load/save.
- **`Ribbon.ts`** — a pluggable icon registry only: `addIcon({id, label,
  onClick})` / `removeIcon(id)`. It has no knowledge of sidebars or any other
  component. This stage wires 1-2 placeholder icons to demonstrate the
  registry; real commands come later.
- **`Sidebar.ts`** — shared implementation for both left and right sidebars,
  parameterized by `side: 'left' | 'right'` (which determines which edge the
  resize handle sits on). Contains:
  - a header with a horizontal placeholder tab strip (text-label tabs, no
    icons yet — e.g. left: "Files"/"Search", right: "Outline"/"Backlinks")
    plus a collapse/expand toggle button
  - a content area showing the active tab's placeholder text
  - a resize handle on the edge adjacent to `MainArea`
  - Collapse/expand and resize logic live entirely inside `Sidebar` — it does
    not depend on `Ribbon`.
- **`MainArea.ts`** — a document-tab-strip skeleton (add/switch/close
  placeholder tabs) plus a content pane showing the active tab's placeholder
  text. This is the mount point the future document editor sub-project will
  attach to.
- **`StatusBar.ts`** — bottom bar exposing `setLeft(content)` /
  `setRight(content)` slot methods; empty placeholder content for now.
- **`state.ts`** — `WorkspaceState` type, defaults, and localStorage
  load/save helpers.

### Design principle

Ribbon and Sidebar are decoupled: each sidebar owns its own collapse control.
This keeps every component independently understandable and testable — no
component needs to know about another's internals to do its job.

## Data Model & Persistence

Single localStorage key: `cnote:workspace`.

```ts
interface WorkspaceState {
  leftSidebar: { width: number; collapsed: boolean; activeTabId: string };
  rightSidebar: { width: number; collapsed: boolean; activeTabId: string };
  mainArea: { tabs: { id: string; title: string }[]; activeTabId: string | null };
}
```

- Loading: read from localStorage, wrapped in `try/catch`; shallow-merge each
  slice onto hardcoded defaults so missing/extra fields (e.g. after a future
  schema change) don't break startup. Parse failure or absence falls back to
  full defaults silently.
- Saving: triggered on every meaningful state change (sidebar
  resize-complete, collapse toggle, tab open/close/switch/rename). Resize
  writes once on `pointerup`, not continuously during drag.
- Defaults: `width: 300`, `collapsed: false`, min width `200`, max width
  `600` (also clamped to a fraction of viewport width).

## Interaction Behavior

**Resizing**: a 4px-wide handle (`cursor: col-resize`) between a sidebar and
`MainArea`. `pointerdown` calls `setPointerCapture`; `pointermove` computes
the new width from pointer position, clamps to `[200, 600]` px (and viewport
fraction), and updates a CSS custom property (e.g. `--left-sidebar-width`)
driving the grid column. `pointerup` commits the final width to state and
persists it.

**Collapse/expand**: collapsing shrinks the sidebar to a 40px icon rail
showing only the tab strip's icons (content area hidden, resize handle
disabled). A dedicated chevron button in the header toggles collapse state.
While collapsed, clicking a tab icon also expands the sidebar and activates
that tab (matches Obsidian's feel). Expanding restores the previously
remembered width.

**Main tab-strip skeleton**: starts with one placeholder tab ("Untitled"). A
"+" button adds a new placeholder tab ("Untitled N"); each tab has a "×"
close button; clicking a tab activates it. Content pane shows placeholder
text for the active tab only. Tabs list and active tab are persisted so a
reload restores the exact same set of open tabs — this is the concrete way
persistence gets demonstrated end-to-end at this stage.

## Styling

- Plain CSS, BEM-ish class names, no UI framework.
- Widths driven by CSS custom properties set from TS.
- Follows the existing `src/style.css` default color scheme; no explicit
  dark/light theming requested at this stage.

## Verification

No test framework exists in this project. This stage is a pure UI shell;
verification is manual via `vite dev`:

- Collapse/expand both sidebars via their header toggle.
- Drag-resize both sidebars within the clamped range.
- Add/switch/close tabs in the main tab-strip skeleton.
- Refresh the page and confirm sidebar widths, collapsed state, active
  sidebar tabs, and main-area tabs are all restored exactly as left.

## Out of Scope (deferred to the document editor/renderer sub-project)

- File tree / search / outline / backlinks real content in sidebars.
- Markdown editing and rendering.
- Real document tabs backed by actual file content.
- Ribbon commands beyond the placeholder demo icons.
- Split panes / multiple leaves per area.
