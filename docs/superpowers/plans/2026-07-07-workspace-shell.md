# Workspace Shell Implementation Plan

> **Superseded.** Tasks 1 (`state.ts`) and 5–11 (`Sidebar`/`MainArea`) were
> replaced by `2026-07-07-workspace-pane-engine.md` after the design moved to
> a recursive split/tabs/leaf model with multi-workspace support (see
> `2026-07-07-workspace-pane-engine-design.md`). Tasks 3 (`Ribbon`, later
> extended) and 4 (`StatusBar`, unchanged) still stand as committed.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an Obsidian-like workspace shell (ribbon, resizable/collapsible left & right sidebars, main tab-strip skeleton, status bar) with layout state persisted to `localStorage`, on top of the existing Vite + TypeScript scaffold.

**Architecture:** A CSS Grid root (`Workspace`) hosts five independently-owned components — `Ribbon` (pluggable icon registry), `Sidebar` (shared class for both left/right, handling tab-switching, collapse, and resize), `MainArea` (document-tab-strip skeleton), and `StatusBar` (two-slot bottom bar). All layout state (`WorkspaceState`) is defined once in `state.ts` and round-trips through `localStorage` via a small load/save pair. No component depends on another's internals — `Workspace` is the only place that wires them together.

**Tech Stack:** Vite + TypeScript, no UI framework, native DOM APIs. No new npm dependencies. Node's built-in `node --test` runner (Node 26, installed) executes pure-logic tests directly against `.ts` files — this project's `tsconfig.json` already sets `erasableSyntaxOnly: true`, signaling type-stripped execution is the intended model, so no test framework needs to be installed.

Reference spec: `docs/superpowers/specs/2026-07-07-workspace-shell-design.md`

## Global Constraints

- No new npm dependencies — stay on the existing `vite` + `typescript` devDependencies only.
- All new TypeScript must satisfy the existing `tsconfig.json` compiler options: `noUnusedLocals`, `noUnusedParameters`, `erasableSyntaxOnly` (**no enums, no constructor parameter-property shorthand like `constructor(private x: T)`, no namespaces with runtime values**), `noFallthroughCasesInSwitch`.
- No UI framework. Build all DOM with `document.createElement` and native event listeners.
- Persist all workspace layout state under a single `localStorage` key, `cnote:workspace` (defined as `STORAGE_KEY` in `state.ts`).
- Imports use explicit `.ts` extensions, matching the existing `main.ts` → `./counter.ts` convention (`allowImportingTsExtensions` is enabled in `tsconfig.json`).
- DOM-facing tasks are verified manually via `npm run dev` in a browser — no jsdom or browser test runner is introduced. Pure-logic tasks (`state.ts`) are verified with `node --test src/workspace/*.test.ts`.
- Sidebar width is clamped to `[SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH]` = `[200, 600]` (both exported from `state.ts`).

---

### Task 1: State module (types, defaults, load/save)

**Files:**
- Create: `src/workspace/state.ts`
- Create: `src/workspace/state.test.ts`
- Modify: `package.json` (add a `test` script)

**Interfaces:**
- Produces: `SidebarState { width: number; collapsed: boolean; activeTabId: string }`, `MainAreaTab { id: string; title: string }`, `MainAreaState { tabs: MainAreaTab[]; activeTabId: string | null }`, `WorkspaceState { leftSidebar: SidebarState; rightSidebar: SidebarState; mainArea: MainAreaState }`, `DEFAULT_STATE: WorkspaceState`, `STORAGE_KEY: string`, `SIDEBAR_MIN_WIDTH: number`, `SIDEBAR_MAX_WIDTH: number`, `clamp(value: number, min: number, max: number): number`, `loadState(storage: { getItem, setItem }): WorkspaceState`, `saveState(storage: { getItem, setItem }, state: WorkspaceState): void`. All later tasks import from this module.

- [ ] **Step 1: Write the failing test**

Create `src/workspace/state.test.ts`:

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clamp,
  loadState,
  saveState,
  DEFAULT_STATE,
  STORAGE_KEY,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_MAX_WIDTH,
} from './state.ts';

class MemoryStorage {
  private store = new Map<string, string>();

  getItem(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
}

test('clamp restricts value to the given range', () => {
  assert.equal(clamp(250, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH), 250);
  assert.equal(clamp(50, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH), SIDEBAR_MIN_WIDTH);
  assert.equal(clamp(9999, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH), SIDEBAR_MAX_WIDTH);
});

test('loadState returns defaults when storage is empty', () => {
  const storage = new MemoryStorage();
  const state = loadState(storage);
  assert.deepEqual(state, DEFAULT_STATE);
});

test('loadState returns defaults when storage has invalid JSON', () => {
  const storage = new MemoryStorage();
  storage.setItem(STORAGE_KEY, '{not valid json');
  const state = loadState(storage);
  assert.deepEqual(state, DEFAULT_STATE);
});

test('saveState then loadState round-trips a modified state', () => {
  const storage = new MemoryStorage();
  const modified = {
    ...DEFAULT_STATE,
    leftSidebar: { width: 350, collapsed: true, activeTabId: 'search' },
  };
  saveState(storage, modified);
  const reloaded = loadState(storage);
  assert.deepEqual(reloaded, modified);
});

test('loadState merges partial saved data onto defaults', () => {
  const storage = new MemoryStorage();
  storage.setItem(STORAGE_KEY, JSON.stringify({ leftSidebar: { width: 400 } }));
  const state = loadState(storage);
  assert.equal(state.leftSidebar.width, 400);
  assert.equal(state.leftSidebar.collapsed, DEFAULT_STATE.leftSidebar.collapsed);
  assert.deepEqual(state.rightSidebar, DEFAULT_STATE.rightSidebar);
});

test('loadState clamps an out-of-range width from storage', () => {
  const storage = new MemoryStorage();
  storage.setItem(STORAGE_KEY, JSON.stringify({ leftSidebar: { width: 9999 } }));
  const state = loadState(storage);
  assert.equal(state.leftSidebar.width, SIDEBAR_MAX_WIDTH);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test src/workspace/*.test.ts`
Expected: FAIL — `Cannot find module './state.ts'` (the file doesn't exist yet).

- [ ] **Step 3: Implement `state.ts`**

Create `src/workspace/state.ts`:

```ts
export interface SidebarState {
  width: number;
  collapsed: boolean;
  activeTabId: string;
}

export interface MainAreaTab {
  id: string;
  title: string;
}

export interface MainAreaState {
  tabs: MainAreaTab[];
  activeTabId: string | null;
}

export interface WorkspaceState {
  leftSidebar: SidebarState;
  rightSidebar: SidebarState;
  mainArea: MainAreaState;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const STORAGE_KEY = 'cnote:workspace';
export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 600;

export const DEFAULT_STATE: WorkspaceState = {
  leftSidebar: { width: 300, collapsed: false, activeTabId: 'files' },
  rightSidebar: { width: 300, collapsed: false, activeTabId: 'outline' },
  mainArea: {
    tabs: [{ id: 'tab-1', title: 'Untitled' }],
    activeTabId: 'tab-1',
  },
};

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function mergeSidebarState(
  partial: Partial<SidebarState> | undefined,
  fallback: SidebarState,
): SidebarState {
  return {
    width:
      typeof partial?.width === 'number'
        ? clamp(partial.width, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH)
        : fallback.width,
    collapsed:
      typeof partial?.collapsed === 'boolean' ? partial.collapsed : fallback.collapsed,
    activeTabId:
      typeof partial?.activeTabId === 'string' ? partial.activeTabId : fallback.activeTabId,
  };
}

function mergeMainAreaState(
  partial: Partial<MainAreaState> | undefined,
  fallback: MainAreaState,
): MainAreaState {
  if (!partial) return fallback;
  return {
    tabs: Array.isArray(partial.tabs) ? partial.tabs : fallback.tabs,
    activeTabId: partial.activeTabId !== undefined ? partial.activeTabId : fallback.activeTabId,
  };
}

export function loadState(storage: StorageLike): WorkspaceState {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw) as Partial<WorkspaceState>;
    return {
      leftSidebar: mergeSidebarState(parsed.leftSidebar, DEFAULT_STATE.leftSidebar),
      rightSidebar: mergeSidebarState(parsed.rightSidebar, DEFAULT_STATE.rightSidebar),
      mainArea: mergeMainAreaState(parsed.mainArea, DEFAULT_STATE.mainArea),
    };
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

export function saveState(storage: StorageLike, state: WorkspaceState): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore write failures (e.g. private-browsing storage quota)
  }
}
```

- [ ] **Step 4: Add the `test` script and run the tests**

Modify `package.json` — add a `test` entry to `scripts`:

```json
{
  "name": "cnote",
  "private": true,
  "version": "0.0.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc && vite build",
    "preview": "vite preview",
    "test": "node --test src/workspace/*.test.ts"
  },
  "devDependencies": {
    "typescript": "~6.0.2",
    "vite": "^8.1.1"
  }
}
```

Run: `npm test`
Expected: PASS — `6 pass, 0 fail` (or similar; all 6 tests green).

- [ ] **Step 5: Commit**

```bash
git add src/workspace/state.ts src/workspace/state.test.ts package.json
git commit -m "Add workspace state module with load/save persistence"
```

---

### Task 2: Workspace grid skeleton

**Files:**
- Create: `src/workspace/workspace.css`
- Create: `src/workspace/Workspace.ts`
- Modify: `src/main.ts`

**Interfaces:**
- Consumes: nothing from Task 1 yet (state wiring happens in Tasks 9 & 11).
- Produces: `class Workspace { readonly el: HTMLElement; constructor(storage: Storage) }`. Later tasks replace the placeholder children created here one at a time, and extend `workspace.css`.

- [ ] **Step 1: Create the stylesheet**

Create `src/workspace/workspace.css`:

```css
:root {
  --ribbon-width: 44px;
  --statusbar-height: 28px;
  --sidebar-collapsed-width: 40px;
}

html,
body {
  margin: 0;
  height: 100%;
}

#app {
  height: 100vh;
}

.workspace {
  display: grid;
  grid-template-columns: var(--ribbon-width) auto minmax(0, 1fr) auto;
  grid-template-rows: minmax(0, 1fr) var(--statusbar-height);
  grid-template-areas:
    'ribbon left main right'
    'statusbar statusbar statusbar statusbar';
  height: 100%;
  font-family: system-ui, sans-serif;
  font-size: 13px;
  color: #dcddde;
  background: #1e1e1e;
}

.workspace-ribbon {
  grid-area: ribbon;
  grid-row: 1 / 3;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 8px 0;
  background: #262626;
  border-right: 1px solid #363636;
}

.workspace-sidebar {
  grid-row: 1;
  display: flex;
  flex-direction: column;
  background: #262626;
  overflow: hidden;
  position: relative;
  width: var(--sidebar-width);
}

.workspace-sidebar--left {
  grid-area: left;
  border-right: 1px solid #363636;
}

.workspace-sidebar--right {
  grid-area: right;
  border-left: 1px solid #363636;
}

.workspace-main {
  grid-area: main;
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: #1e1e1e;
}

.workspace-statusbar {
  grid-area: statusbar;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 10px;
  background: #262626;
  border-top: 1px solid #363636;
  font-size: 12px;
  color: #8a8a8a;
}
```

- [ ] **Step 2: Create `Workspace.ts` with plain placeholder regions**

Create `src/workspace/Workspace.ts`:

```ts
export class Workspace {
  readonly el: HTMLElement;

  constructor(_storage: Storage) {
    this.el = document.createElement('div');
    this.el.className = 'workspace';

    const ribbon = document.createElement('div');
    ribbon.className = 'workspace-ribbon';
    ribbon.textContent = 'R';

    const leftSidebar = document.createElement('div');
    leftSidebar.className = 'workspace-sidebar workspace-sidebar--left';
    leftSidebar.style.setProperty('--sidebar-width', '300px');
    leftSidebar.textContent = 'Left sidebar';

    const main = document.createElement('div');
    main.className = 'workspace-main';
    main.textContent = 'Main';

    const rightSidebar = document.createElement('div');
    rightSidebar.className = 'workspace-sidebar workspace-sidebar--right';
    rightSidebar.style.setProperty('--sidebar-width', '300px');
    rightSidebar.textContent = 'Right sidebar';

    const statusBar = document.createElement('div');
    statusBar.className = 'workspace-statusbar';
    statusBar.textContent = 'Status bar';

    this.el.append(ribbon, leftSidebar, main, rightSidebar, statusBar);
  }
}
```

- [ ] **Step 3: Wire it into `main.ts`**

Replace the full contents of `src/main.ts` with:

```ts
import './workspace/workspace.css';
import { Workspace } from './workspace/Workspace.ts';

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = '';
const workspace = new Workspace(window.localStorage);
app.appendChild(workspace.el);
```

- [ ] **Step 4: Manually verify the grid layout**

Run: `npm run dev` and open the printed local URL in a browser.
Expected: A full-viewport dark layout with a narrow left strip ("R"), a ~300px "Left sidebar" panel, a flexible "Main" area filling the remaining width, a ~300px "Right sidebar" panel, and a full-width "Status bar" strip pinned to the bottom (running underneath the three middle regions, not underneath the ribbon column). Resize the browser window — "Main" should grow/shrink; the other regions should stay fixed width.

- [ ] **Step 5: Commit**

```bash
git add src/workspace/workspace.css src/workspace/Workspace.ts src/main.ts
git commit -m "Add workspace grid skeleton with placeholder regions"
```

---

### Task 3: Ribbon component

**Files:**
- Create: `src/workspace/Ribbon.ts`
- Modify: `src/workspace/workspace.css`
- Modify: `src/workspace/Workspace.ts`

**Interfaces:**
- Produces: `interface RibbonIconOptions { id: string; label: string; onClick: () => void }`, `class Ribbon { readonly el: HTMLElement; addIcon(options: RibbonIconOptions): void; removeIcon(id: string): void }`.
- Consumes (in `Workspace.ts`): nothing new — replaces the placeholder ribbon `div` from Task 2.

- [ ] **Step 1: Implement `Ribbon.ts`**

Create `src/workspace/Ribbon.ts`:

```ts
export interface RibbonIconOptions {
  id: string;
  label: string;
  onClick: () => void;
}

export class Ribbon {
  readonly el: HTMLElement;
  private icons = new Map<string, HTMLButtonElement>();

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'workspace-ribbon';
  }

  addIcon(options: RibbonIconOptions): void {
    if (this.icons.has(options.id)) {
      throw new Error(`Ribbon icon "${options.id}" already exists`);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'workspace-ribbon__icon';
    btn.title = options.label;
    btn.textContent = options.label.charAt(0).toUpperCase();
    btn.addEventListener('click', options.onClick);
    this.el.appendChild(btn);
    this.icons.set(options.id, btn);
  }

  removeIcon(id: string): void {
    const btn = this.icons.get(id);
    if (!btn) return;
    btn.remove();
    this.icons.delete(id);
  }
}
```

- [ ] **Step 2: Add ribbon icon styling**

Append to `src/workspace/workspace.css`:

```css
.workspace-ribbon__icon {
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-weight: 600;
}

.workspace-ribbon__icon:hover {
  background: #363636;
}
```

- [ ] **Step 3: Wire `Ribbon` into `Workspace`**

Modify `src/workspace/Workspace.ts` — replace the whole file:

```ts
import { Ribbon } from './Ribbon.ts';

export class Workspace {
  readonly el: HTMLElement;
  private ribbon: Ribbon;

  constructor(_storage: Storage) {
    this.el = document.createElement('div');
    this.el.className = 'workspace';

    this.ribbon = new Ribbon();
    this.ribbon.addIcon({
      id: 'demo',
      label: 'Demo',
      onClick: () => console.log('ribbon demo icon clicked'),
    });

    const leftSidebar = document.createElement('div');
    leftSidebar.className = 'workspace-sidebar workspace-sidebar--left';
    leftSidebar.style.setProperty('--sidebar-width', '300px');
    leftSidebar.textContent = 'Left sidebar';

    const main = document.createElement('div');
    main.className = 'workspace-main';
    main.textContent = 'Main';

    const rightSidebar = document.createElement('div');
    rightSidebar.className = 'workspace-sidebar workspace-sidebar--right';
    rightSidebar.style.setProperty('--sidebar-width', '300px');
    rightSidebar.textContent = 'Right sidebar';

    const statusBar = document.createElement('div');
    statusBar.className = 'workspace-statusbar';
    statusBar.textContent = 'Status bar';

    this.el.append(this.ribbon.el, leftSidebar, main, rightSidebar, statusBar);
  }
}
```

- [ ] **Step 4: Manually verify**

Run: `npm run dev`, open the browser.
Expected: The ribbon shows a single round-ish "D" icon button. Hovering it shows a subtle background highlight and the tooltip "Demo". Clicking it logs `ribbon demo icon clicked` in the browser devtools console.

- [ ] **Step 5: Commit**

```bash
git add src/workspace/Ribbon.ts src/workspace/workspace.css src/workspace/Workspace.ts
git commit -m "Add pluggable Ribbon icon registry"
```

---

### Task 4: StatusBar component

**Files:**
- Create: `src/workspace/StatusBar.ts`
- Modify: `src/workspace/Workspace.ts`

**Interfaces:**
- Produces: `class StatusBar { readonly el: HTMLElement; setLeft(content: string): void; setRight(content: string): void }`.
- Consumes: nothing new — replaces the placeholder status-bar `div` from Task 2.

- [ ] **Step 1: Implement `StatusBar.ts`**

Create `src/workspace/StatusBar.ts`:

```ts
export class StatusBar {
  readonly el: HTMLElement;
  private leftEl: HTMLElement;
  private rightEl: HTMLElement;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'workspace-statusbar';

    this.leftEl = document.createElement('div');
    this.leftEl.className = 'workspace-statusbar__left';

    this.rightEl = document.createElement('div');
    this.rightEl.className = 'workspace-statusbar__right';

    this.el.append(this.leftEl, this.rightEl);
  }

  setLeft(content: string): void {
    this.leftEl.textContent = content;
  }

  setRight(content: string): void {
    this.rightEl.textContent = content;
  }
}
```

- [ ] **Step 2: Wire `StatusBar` into `Workspace`**

Modify `src/workspace/Workspace.ts` — replace the whole file:

```ts
import { Ribbon } from './Ribbon.ts';
import { StatusBar } from './StatusBar.ts';

export class Workspace {
  readonly el: HTMLElement;
  private ribbon: Ribbon;
  private statusBar: StatusBar;

  constructor(_storage: Storage) {
    this.el = document.createElement('div');
    this.el.className = 'workspace';

    this.ribbon = new Ribbon();
    this.ribbon.addIcon({
      id: 'demo',
      label: 'Demo',
      onClick: () => console.log('ribbon demo icon clicked'),
    });

    const leftSidebar = document.createElement('div');
    leftSidebar.className = 'workspace-sidebar workspace-sidebar--left';
    leftSidebar.style.setProperty('--sidebar-width', '300px');
    leftSidebar.textContent = 'Left sidebar';

    const main = document.createElement('div');
    main.className = 'workspace-main';
    main.textContent = 'Main';

    const rightSidebar = document.createElement('div');
    rightSidebar.className = 'workspace-sidebar workspace-sidebar--right';
    rightSidebar.style.setProperty('--sidebar-width', '300px');
    rightSidebar.textContent = 'Right sidebar';

    this.statusBar = new StatusBar();
    this.statusBar.setLeft('cnote workspace shell');
    this.statusBar.setRight('就绪');

    this.el.append(this.ribbon.el, leftSidebar, main, rightSidebar, this.statusBar.el);
  }
}
```

- [ ] **Step 3: Manually verify**

Run: `npm run dev`, open the browser.
Expected: The bottom status bar shows "cnote workspace shell" on the left and "就绪" on the right, spaced apart (`justify-content: space-between` from Task 2's CSS).

- [ ] **Step 4: Commit**

```bash
git add src/workspace/StatusBar.ts src/workspace/Workspace.ts
git commit -m "Add StatusBar component with left/right slots"
```

---

### Task 5: Sidebar component — tab switching (left instance)

**Files:**
- Create: `src/workspace/Sidebar.ts`
- Modify: `src/workspace/workspace.css`
- Modify: `src/workspace/Workspace.ts`

**Interfaces:**
- Consumes: `SidebarState` type from `src/workspace/state.ts` (Task 1).
- Produces: `interface SidebarTabDef { id: string; label: string; placeholderText: string }`, `interface SidebarOptions { side: 'left' | 'right'; tabs: SidebarTabDef[]; initial: SidebarState; onChange: (state: SidebarState) => void }`, `class Sidebar { readonly el: HTMLElement; constructor(options: SidebarOptions) }`. Tasks 6, 7, 8 all build on this exact constructor signature.

- [ ] **Step 1: Implement `Sidebar.ts` (tabs only, no collapse/resize yet)**

Create `src/workspace/Sidebar.ts`:

```ts
import type { SidebarState } from './state.ts';

export interface SidebarTabDef {
  id: string;
  label: string;
  placeholderText: string;
}

export interface SidebarOptions {
  side: 'left' | 'right';
  tabs: SidebarTabDef[];
  initial: SidebarState;
  onChange: (state: SidebarState) => void;
}

export class Sidebar {
  readonly el: HTMLElement;
  private tabs: SidebarTabDef[];
  private state: SidebarState;
  private onChange: (state: SidebarState) => void;
  private tabButtons = new Map<string, HTMLButtonElement>();
  private contentEl: HTMLElement;

  constructor(options: SidebarOptions) {
    this.tabs = options.tabs;
    this.state = { ...options.initial };
    this.onChange = options.onChange;

    this.el = document.createElement('div');
    this.el.className = `workspace-sidebar workspace-sidebar--${options.side}`;
    this.el.style.setProperty('--sidebar-width', `${this.state.width}px`);

    const header = document.createElement('div');
    header.className = 'workspace-sidebar__header';

    const tabsEl = document.createElement('div');
    tabsEl.className = 'workspace-sidebar__tabs';
    for (const tab of this.tabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'workspace-sidebar__tab';
      btn.textContent = tab.label;
      btn.addEventListener('click', () => this.handleTabClick(tab.id));
      tabsEl.appendChild(btn);
      this.tabButtons.set(tab.id, btn);
    }
    header.appendChild(tabsEl);

    this.contentEl = document.createElement('div');
    this.contentEl.className = 'workspace-sidebar__content';

    this.el.append(header, this.contentEl);
    this.updateActiveTabUI();
  }

  private handleTabClick(tabId: string): void {
    this.state.activeTabId = tabId;
    this.updateActiveTabUI();
    this.onChange({ ...this.state });
  }

  private updateActiveTabUI(): void {
    for (const [tabId, btn] of this.tabButtons) {
      btn.classList.toggle('workspace-sidebar__tab--active', tabId === this.state.activeTabId);
    }
    const activeTab = this.tabs.find((t) => t.id === this.state.activeTabId);
    this.contentEl.textContent = activeTab ? activeTab.placeholderText : '';
  }
}
```

- [ ] **Step 2: Add tab-strip styling**

Append to `src/workspace/workspace.css`:

```css
.workspace-sidebar__header {
  display: flex;
  align-items: center;
  border-bottom: 1px solid #363636;
  flex-shrink: 0;
}

.workspace-sidebar__tabs {
  display: flex;
  flex: 1;
  overflow: hidden;
}

.workspace-sidebar__tab {
  border: none;
  background: transparent;
  color: inherit;
  padding: 6px 10px;
  cursor: pointer;
  white-space: nowrap;
  font-size: 12px;
}

.workspace-sidebar__tab--active {
  color: #fff;
  border-bottom: 2px solid #7f6df2;
}

.workspace-sidebar__content {
  flex: 1;
  padding: 10px;
  overflow: auto;
}
```

- [ ] **Step 3: Wire the left `Sidebar` into `Workspace`**

Modify `src/workspace/Workspace.ts` — replace the whole file:

```ts
import { Ribbon } from './Ribbon.ts';
import { Sidebar } from './Sidebar.ts';
import { StatusBar } from './StatusBar.ts';
import { DEFAULT_STATE } from './state.ts';

export class Workspace {
  readonly el: HTMLElement;
  private ribbon: Ribbon;
  private leftSidebar: Sidebar;
  private statusBar: StatusBar;

  constructor(_storage: Storage) {
    this.el = document.createElement('div');
    this.el.className = 'workspace';

    this.ribbon = new Ribbon();
    this.ribbon.addIcon({
      id: 'demo',
      label: 'Demo',
      onClick: () => console.log('ribbon demo icon clicked'),
    });

    this.leftSidebar = new Sidebar({
      side: 'left',
      tabs: [
        { id: 'files', label: 'Files', placeholderText: '占位内容区 - 文件树尚未接入' },
        { id: 'search', label: 'Search', placeholderText: '占位内容区 - 搜索尚未接入' },
      ],
      initial: DEFAULT_STATE.leftSidebar,
      onChange: (s) => console.log('left sidebar state changed', s),
    });

    const main = document.createElement('div');
    main.className = 'workspace-main';
    main.textContent = 'Main';

    const rightSidebar = document.createElement('div');
    rightSidebar.className = 'workspace-sidebar workspace-sidebar--right';
    rightSidebar.style.setProperty('--sidebar-width', '300px');
    rightSidebar.textContent = 'Right sidebar';

    this.statusBar = new StatusBar();
    this.statusBar.setLeft('cnote workspace shell');
    this.statusBar.setRight('就绪');

    this.el.append(
      this.ribbon.el,
      this.leftSidebar.el,
      main,
      rightSidebar,
      this.statusBar.el,
    );
  }
}
```

- [ ] **Step 4: Manually verify**

Run: `npm run dev`, open the browser.
Expected: The left sidebar shows two tabs, "Files" and "Search". "Files" is active by default (underlined) and its content area shows "占位内容区 - 文件树尚未接入". Clicking "Search" switches the underline and the content text to "占位内容区 - 搜索尚未接入", and logs the new state object to the console.

- [ ] **Step 5: Commit**

```bash
git add src/workspace/Sidebar.ts src/workspace/workspace.css src/workspace/Workspace.ts
git commit -m "Add Sidebar component with tab switching, wire left instance"
```

---

### Task 6: Sidebar collapse/expand

**Files:**
- Modify: `src/workspace/Sidebar.ts`
- Modify: `src/workspace/workspace.css`

**Interfaces:**
- No change to `SidebarOptions`/constructor signature — Task 8's right-sidebar instantiation and Task 9's persistence wiring both rely on this staying stable.

- [ ] **Step 1: Add the collapse toggle to `Sidebar.ts`**

Modify `src/workspace/Sidebar.ts` — replace the whole file:

```ts
import type { SidebarState } from './state.ts';

export interface SidebarTabDef {
  id: string;
  label: string;
  placeholderText: string;
}

export interface SidebarOptions {
  side: 'left' | 'right';
  tabs: SidebarTabDef[];
  initial: SidebarState;
  onChange: (state: SidebarState) => void;
}

export class Sidebar {
  readonly el: HTMLElement;
  private tabs: SidebarTabDef[];
  private state: SidebarState;
  private onChange: (state: SidebarState) => void;
  private tabButtons = new Map<string, HTMLButtonElement>();
  private contentEl: HTMLElement;

  constructor(options: SidebarOptions) {
    this.tabs = options.tabs;
    this.state = { ...options.initial };
    this.onChange = options.onChange;

    this.el = document.createElement('div');
    this.el.className = `workspace-sidebar workspace-sidebar--${options.side}`;
    this.el.style.setProperty('--sidebar-width', `${this.state.width}px`);

    const header = document.createElement('div');
    header.className = 'workspace-sidebar__header';

    const tabsEl = document.createElement('div');
    tabsEl.className = 'workspace-sidebar__tabs';
    for (const tab of this.tabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'workspace-sidebar__tab';
      btn.textContent = tab.label;
      btn.addEventListener('click', () => this.handleTabClick(tab.id));
      tabsEl.appendChild(btn);
      this.tabButtons.set(tab.id, btn);
    }

    const collapseToggle = document.createElement('button');
    collapseToggle.type = 'button';
    collapseToggle.className = 'workspace-sidebar__collapse-toggle';
    collapseToggle.textContent = '«';
    collapseToggle.title = '折叠/展开';
    collapseToggle.addEventListener('click', () => this.handleCollapseToggle());

    header.append(tabsEl, collapseToggle);

    this.contentEl = document.createElement('div');
    this.contentEl.className = 'workspace-sidebar__content';

    this.el.append(header, this.contentEl);

    this.updateActiveTabUI();
    this.updateCollapsedUI();
  }

  private handleTabClick(tabId: string): void {
    this.state.activeTabId = tabId;
    if (this.state.collapsed) {
      this.state.collapsed = false;
    }
    this.updateActiveTabUI();
    this.updateCollapsedUI();
    this.onChange({ ...this.state });
  }

  private handleCollapseToggle(): void {
    this.state.collapsed = !this.state.collapsed;
    this.updateCollapsedUI();
    this.onChange({ ...this.state });
  }

  private updateActiveTabUI(): void {
    for (const [tabId, btn] of this.tabButtons) {
      btn.classList.toggle('workspace-sidebar__tab--active', tabId === this.state.activeTabId);
    }
    const activeTab = this.tabs.find((t) => t.id === this.state.activeTabId);
    this.contentEl.textContent = activeTab ? activeTab.placeholderText : '';
  }

  private updateCollapsedUI(): void {
    this.el.classList.toggle('workspace-sidebar--collapsed', this.state.collapsed);
  }
}
```

- [ ] **Step 2: Add collapsed-state styling**

Append to `src/workspace/workspace.css`:

```css
.workspace-sidebar--collapsed {
  width: var(--sidebar-collapsed-width) !important;
}

.workspace-sidebar--collapsed .workspace-sidebar__tabs {
  flex-direction: column;
}

.workspace-sidebar__tab--active {
  color: #fff;
}

.workspace-sidebar--collapsed .workspace-sidebar__tab {
  border-left: 2px solid transparent;
}

.workspace-sidebar--collapsed .workspace-sidebar__tab--active {
  border-left: 2px solid #7f6df2;
}

.workspace-sidebar__collapse-toggle {
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  width: 24px;
  height: 24px;
  flex-shrink: 0;
}

.workspace-sidebar--collapsed .workspace-sidebar__content {
  display: none;
}
```

- [ ] **Step 3: Manually verify**

Run: `npm run dev`, open the browser.
Expected: A "«" button appears at the end of the left sidebar's header. Clicking it shrinks the sidebar to a narrow 40px icon rail (content hidden, tab labels still visible stacked vertically). Clicking "«" again restores the full-width view. While collapsed, clicking the "Search" tab label in the rail both switches the active tab and re-expands the sidebar to full width.

- [ ] **Step 4: Commit**

```bash
git add src/workspace/Sidebar.ts src/workspace/workspace.css
git commit -m "Add collapse/expand behavior to Sidebar"
```

---

### Task 7: Sidebar resize

**Files:**
- Modify: `src/workspace/Sidebar.ts`
- Modify: `src/workspace/workspace.css`

**Interfaces:**
- No change to `SidebarOptions`/constructor signature.

- [ ] **Step 1: Add the resize handle to `Sidebar.ts`**

Modify `src/workspace/Sidebar.ts` — replace the whole file:

```ts
import type { SidebarState } from './state.ts';
import { clamp, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH } from './state.ts';

export interface SidebarTabDef {
  id: string;
  label: string;
  placeholderText: string;
}

export interface SidebarOptions {
  side: 'left' | 'right';
  tabs: SidebarTabDef[];
  initial: SidebarState;
  onChange: (state: SidebarState) => void;
}

export class Sidebar {
  readonly el: HTMLElement;
  private tabs: SidebarTabDef[];
  private state: SidebarState;
  private onChange: (state: SidebarState) => void;
  private expandedWidth: number;
  private tabButtons = new Map<string, HTMLButtonElement>();
  private contentEl: HTMLElement;
  private resizerEl: HTMLElement;

  constructor(options: SidebarOptions) {
    this.tabs = options.tabs;
    this.state = { ...options.initial };
    this.onChange = options.onChange;
    this.expandedWidth = this.state.width;

    this.el = document.createElement('div');
    this.el.className = `workspace-sidebar workspace-sidebar--${options.side}`;
    this.el.style.setProperty('--sidebar-width', `${this.state.width}px`);

    const header = document.createElement('div');
    header.className = 'workspace-sidebar__header';

    const tabsEl = document.createElement('div');
    tabsEl.className = 'workspace-sidebar__tabs';
    for (const tab of this.tabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'workspace-sidebar__tab';
      btn.textContent = tab.label;
      btn.addEventListener('click', () => this.handleTabClick(tab.id));
      tabsEl.appendChild(btn);
      this.tabButtons.set(tab.id, btn);
    }

    const collapseToggle = document.createElement('button');
    collapseToggle.type = 'button';
    collapseToggle.className = 'workspace-sidebar__collapse-toggle';
    collapseToggle.textContent = '«';
    collapseToggle.title = '折叠/展开';
    collapseToggle.addEventListener('click', () => this.handleCollapseToggle());

    header.append(tabsEl, collapseToggle);

    this.contentEl = document.createElement('div');
    this.contentEl.className = 'workspace-sidebar__content';

    this.resizerEl = document.createElement('div');
    this.resizerEl.className = 'workspace-sidebar__resizer';
    this.resizerEl.addEventListener('pointerdown', (e) => this.handleResizeStart(e, options.side));

    this.el.append(header, this.contentEl, this.resizerEl);

    this.updateActiveTabUI();
    this.updateCollapsedUI();
  }

  private handleTabClick(tabId: string): void {
    this.state.activeTabId = tabId;
    if (this.state.collapsed) {
      this.state.collapsed = false;
    }
    this.updateActiveTabUI();
    this.updateCollapsedUI();
    this.onChange({ ...this.state });
  }

  private handleCollapseToggle(): void {
    this.state.collapsed = !this.state.collapsed;
    this.updateCollapsedUI();
    this.onChange({ ...this.state });
  }

  private updateActiveTabUI(): void {
    for (const [tabId, btn] of this.tabButtons) {
      btn.classList.toggle('workspace-sidebar__tab--active', tabId === this.state.activeTabId);
    }
    const activeTab = this.tabs.find((t) => t.id === this.state.activeTabId);
    this.contentEl.textContent = activeTab ? activeTab.placeholderText : '';
  }

  private updateCollapsedUI(): void {
    this.el.classList.toggle('workspace-sidebar--collapsed', this.state.collapsed);
  }

  private handleResizeStart(event: PointerEvent, side: 'left' | 'right'): void {
    event.preventDefault();
    this.resizerEl.setPointerCapture(event.pointerId);
    this.resizerEl.classList.add('workspace-sidebar__resizer--active');
    const startX = event.clientX;
    const startWidth = this.expandedWidth;

    const handleMove = (moveEvent: PointerEvent) => {
      const delta = side === 'left' ? moveEvent.clientX - startX : startX - moveEvent.clientX;
      this.expandedWidth = clamp(startWidth + delta, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH);
      this.el.style.setProperty('--sidebar-width', `${this.expandedWidth}px`);
    };

    const handleUp = () => {
      this.resizerEl.classList.remove('workspace-sidebar__resizer--active');
      this.resizerEl.releasePointerCapture(event.pointerId);
      this.resizerEl.removeEventListener('pointermove', handleMove);
      this.resizerEl.removeEventListener('pointerup', handleUp);
      this.state.width = this.expandedWidth;
      this.onChange({ ...this.state });
    };

    this.resizerEl.addEventListener('pointermove', handleMove);
    this.resizerEl.addEventListener('pointerup', handleUp);
  }
}
```

- [ ] **Step 2: Add resizer styling**

Append to `src/workspace/workspace.css`:

```css
.workspace-sidebar__resizer {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 4px;
  cursor: col-resize;
  background: transparent;
}

.workspace-sidebar--left .workspace-sidebar__resizer {
  right: -2px;
}

.workspace-sidebar--right .workspace-sidebar__resizer {
  left: -2px;
}

.workspace-sidebar__resizer:hover,
.workspace-sidebar__resizer--active {
  background: #7f6df2;
}

.workspace-sidebar--collapsed .workspace-sidebar__resizer {
  display: none;
}
```

- [ ] **Step 3: Manually verify**

Run: `npm run dev`, open the browser.
Expected: Hovering the left sidebar's right edge shows a purple `col-resize` cursor line. Dragging it right/left resizes the sidebar live; dragging past 600px stops growing at 600px, dragging below 200px stops shrinking at 200px. Releasing the mouse keeps the new width. Reloading the page loses the width (persistence isn't wired until Task 9) but resizing itself works within one session.

- [ ] **Step 4: Commit**

```bash
git add src/workspace/Sidebar.ts src/workspace/workspace.css
git commit -m "Add drag-to-resize behavior to Sidebar"
```

---

### Task 8: Right sidebar instantiation

**Files:**
- Modify: `src/workspace/Workspace.ts`

**Interfaces:**
- Consumes: the same `Sidebar` class and `SidebarOptions` from Tasks 5–7, unchanged.

- [ ] **Step 1: Replace the placeholder right-sidebar `div` with a real `Sidebar`**

Modify `src/workspace/Workspace.ts` — replace the whole file:

```ts
import { Ribbon } from './Ribbon.ts';
import { Sidebar } from './Sidebar.ts';
import { StatusBar } from './StatusBar.ts';
import { DEFAULT_STATE } from './state.ts';

export class Workspace {
  readonly el: HTMLElement;
  private ribbon: Ribbon;
  private leftSidebar: Sidebar;
  private rightSidebar: Sidebar;
  private statusBar: StatusBar;

  constructor(_storage: Storage) {
    this.el = document.createElement('div');
    this.el.className = 'workspace';

    this.ribbon = new Ribbon();
    this.ribbon.addIcon({
      id: 'demo',
      label: 'Demo',
      onClick: () => console.log('ribbon demo icon clicked'),
    });

    this.leftSidebar = new Sidebar({
      side: 'left',
      tabs: [
        { id: 'files', label: 'Files', placeholderText: '占位内容区 - 文件树尚未接入' },
        { id: 'search', label: 'Search', placeholderText: '占位内容区 - 搜索尚未接入' },
      ],
      initial: DEFAULT_STATE.leftSidebar,
      onChange: (s) => console.log('left sidebar state changed', s),
    });

    this.rightSidebar = new Sidebar({
      side: 'right',
      tabs: [
        { id: 'outline', label: 'Outline', placeholderText: '占位内容区 - 大纲尚未接入' },
        { id: 'backlinks', label: 'Backlinks', placeholderText: '占位内容区 - 反向链接尚未接入' },
      ],
      initial: DEFAULT_STATE.rightSidebar,
      onChange: (s) => console.log('right sidebar state changed', s),
    });

    const main = document.createElement('div');
    main.className = 'workspace-main';
    main.textContent = 'Main';

    this.statusBar = new StatusBar();
    this.statusBar.setLeft('cnote workspace shell');
    this.statusBar.setRight('就绪');

    this.el.append(
      this.ribbon.el,
      this.leftSidebar.el,
      main,
      this.rightSidebar.el,
      this.statusBar.el,
    );
  }
}
```

- [ ] **Step 2: Manually verify**

Run: `npm run dev`, open the browser.
Expected: The right sidebar shows "Outline"/"Backlinks" tabs, independently collapsible and resizable from the left one (its resize handle is on its *left* edge, dragging left grows it, dragging right shrinks it — mirrored from the left sidebar). Collapsing/resizing one sidebar does not affect the other.

- [ ] **Step 3: Commit**

```bash
git add src/workspace/Workspace.ts
git commit -m "Instantiate right sidebar"
```

---

### Task 9: Sidebar persistence

**Files:**
- Modify: `src/workspace/Workspace.ts`

**Interfaces:**
- Consumes: `loadState`, `saveState`, `WorkspaceState` from `src/workspace/state.ts` (Task 1).

- [ ] **Step 1: Load state on startup and save on every sidebar change**

Modify `src/workspace/Workspace.ts` — replace the whole file:

```ts
import { Ribbon } from './Ribbon.ts';
import { Sidebar } from './Sidebar.ts';
import { StatusBar } from './StatusBar.ts';
import { loadState, saveState } from './state.ts';
import type { WorkspaceState } from './state.ts';

export class Workspace {
  readonly el: HTMLElement;
  private storage: Storage;
  private state: WorkspaceState;
  private ribbon: Ribbon;
  private leftSidebar: Sidebar;
  private rightSidebar: Sidebar;
  private statusBar: StatusBar;

  constructor(storage: Storage) {
    this.storage = storage;
    this.state = loadState(storage);

    this.el = document.createElement('div');
    this.el.className = 'workspace';

    this.ribbon = new Ribbon();
    this.ribbon.addIcon({
      id: 'demo',
      label: 'Demo',
      onClick: () => console.log('ribbon demo icon clicked'),
    });

    this.leftSidebar = new Sidebar({
      side: 'left',
      tabs: [
        { id: 'files', label: 'Files', placeholderText: '占位内容区 - 文件树尚未接入' },
        { id: 'search', label: 'Search', placeholderText: '占位内容区 - 搜索尚未接入' },
      ],
      initial: this.state.leftSidebar,
      onChange: (s) => {
        this.state.leftSidebar = s;
        this.persist();
      },
    });

    this.rightSidebar = new Sidebar({
      side: 'right',
      tabs: [
        { id: 'outline', label: 'Outline', placeholderText: '占位内容区 - 大纲尚未接入' },
        { id: 'backlinks', label: 'Backlinks', placeholderText: '占位内容区 - 反向链接尚未接入' },
      ],
      initial: this.state.rightSidebar,
      onChange: (s) => {
        this.state.rightSidebar = s;
        this.persist();
      },
    });

    const main = document.createElement('div');
    main.className = 'workspace-main';
    main.textContent = 'Main';

    this.statusBar = new StatusBar();
    this.statusBar.setLeft('cnote workspace shell');
    this.statusBar.setRight('就绪');

    this.el.append(
      this.ribbon.el,
      this.leftSidebar.el,
      main,
      this.rightSidebar.el,
      this.statusBar.el,
    );
  }

  private persist(): void {
    saveState(this.storage, this.state);
  }
}
```

- [ ] **Step 2: Manually verify persistence**

Run: `npm run dev`, open the browser.
- Resize the left sidebar to roughly 450px, switch its active tab to "Search", and collapse the right sidebar.
- Reload the page.
Expected: The left sidebar reopens at ~450px width with "Search" active; the right sidebar reopens collapsed. Open devtools → Application/Storage → Local Storage, confirm a `cnote:workspace` key exists containing this state as JSON.

- [ ] **Step 3: Commit**

```bash
git add src/workspace/Workspace.ts
git commit -m "Wire sidebar state persistence through localStorage"
```

---

### Task 10: MainArea tab-strip skeleton

**Files:**
- Create: `src/workspace/MainArea.ts`
- Modify: `src/workspace/workspace.css`
- Modify: `src/workspace/Workspace.ts`

**Interfaces:**
- Produces: `interface MainAreaTabState { id: string; title: string }`, `interface MainAreaOptions { initialTabs: MainAreaTabState[]; initialActiveId: string | null; onChange: (tabs: MainAreaTabState[], activeId: string | null) => void }`, `class MainArea { readonly el: HTMLElement; constructor(options: MainAreaOptions) }`. Task 11 wires persistence through the same `onChange` callback.

- [ ] **Step 1: Implement `MainArea.ts`**

Create `src/workspace/MainArea.ts`:

```ts
export interface MainAreaTabState {
  id: string;
  title: string;
}

export interface MainAreaOptions {
  initialTabs: MainAreaTabState[];
  initialActiveId: string | null;
  onChange: (tabs: MainAreaTabState[], activeId: string | null) => void;
}

export class MainArea {
  readonly el: HTMLElement;
  private tabs: MainAreaTabState[];
  private activeId: string | null;
  private onChange: MainAreaOptions['onChange'];
  private tabStripEl: HTMLElement;
  private contentEl: HTMLElement;
  private tabCounter: number;

  constructor(options: MainAreaOptions) {
    this.tabs = options.initialTabs.map((t) => ({ ...t }));
    this.activeId = options.initialActiveId;
    this.onChange = options.onChange;
    this.tabCounter = this.tabs.length;

    this.el = document.createElement('div');
    this.el.className = 'workspace-main';

    this.tabStripEl = document.createElement('div');
    this.tabStripEl.className = 'workspace-main__tabstrip';

    this.contentEl = document.createElement('div');
    this.contentEl.className = 'workspace-main__content';

    this.el.append(this.tabStripEl, this.contentEl);
    this.renderTabs();
    this.renderContent();
  }

  private renderTabs(): void {
    this.tabStripEl.innerHTML = '';

    for (const tab of this.tabs) {
      const tabEl = document.createElement('div');
      tabEl.className = 'workspace-main__tab';
      tabEl.classList.toggle('workspace-main__tab--active', tab.id === this.activeId);
      tabEl.addEventListener('click', () => this.setActiveTab(tab.id));

      const titleEl = document.createElement('span');
      titleEl.textContent = tab.title;

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'workspace-main__tab-close';
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeTab(tab.id);
      });

      tabEl.append(titleEl, closeBtn);
      this.tabStripEl.appendChild(tabEl);
    }

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'workspace-main__tab-add';
    addBtn.textContent = '+';
    addBtn.title = '新建占位标签页';
    addBtn.addEventListener('click', () => this.addTab());
    this.tabStripEl.appendChild(addBtn);
  }

  private renderContent(): void {
    const activeTab = this.tabs.find((t) => t.id === this.activeId);
    this.contentEl.textContent = activeTab
      ? `占位内容区 - "${activeTab.title}" 尚未接入编辑器`
      : '没有打开的标签页';
  }

  private setActiveTab(id: string): void {
    this.activeId = id;
    this.renderTabs();
    this.renderContent();
    this.emitChange();
  }

  private addTab(): void {
    this.tabCounter += 1;
    const tab: MainAreaTabState = {
      id: `tab-${Date.now()}-${this.tabCounter}`,
      title: `Untitled ${this.tabCounter}`,
    };
    this.tabs.push(tab);
    this.activeId = tab.id;
    this.renderTabs();
    this.renderContent();
    this.emitChange();
  }

  private closeTab(id: string): void {
    const index = this.tabs.findIndex((t) => t.id === id);
    if (index === -1) return;
    this.tabs.splice(index, 1);
    if (this.activeId === id) {
      const fallback = this.tabs[index] ?? this.tabs[index - 1];
      this.activeId = fallback ? fallback.id : null;
    }
    this.renderTabs();
    this.renderContent();
    this.emitChange();
  }

  private emitChange(): void {
    this.onChange(
      this.tabs.map((t) => ({ ...t })),
      this.activeId,
    );
  }
}
```

- [ ] **Step 2: Add main tab-strip styling**

Append to `src/workspace/workspace.css`:

```css
.workspace-main__tabstrip {
  display: flex;
  align-items: center;
  border-bottom: 1px solid #363636;
  flex-shrink: 0;
  overflow-x: auto;
}

.workspace-main__tab {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-right: 1px solid #363636;
  cursor: pointer;
  white-space: nowrap;
}

.workspace-main__tab--active {
  background: #2c2c2c;
}

.workspace-main__tab-close {
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-size: 11px;
  line-height: 1;
}

.workspace-main__tab-add {
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  padding: 6px 10px;
}

.workspace-main__content {
  flex: 1;
  padding: 16px;
  overflow: auto;
  color: #8a8a8a;
}
```

- [ ] **Step 3: Wire `MainArea` into `Workspace`**

Modify `src/workspace/Workspace.ts` — replace the whole file:

```ts
import { Ribbon } from './Ribbon.ts';
import { Sidebar } from './Sidebar.ts';
import { MainArea } from './MainArea.ts';
import { StatusBar } from './StatusBar.ts';
import { loadState, saveState } from './state.ts';
import type { WorkspaceState } from './state.ts';

export class Workspace {
  readonly el: HTMLElement;
  private storage: Storage;
  private state: WorkspaceState;
  private ribbon: Ribbon;
  private leftSidebar: Sidebar;
  private rightSidebar: Sidebar;
  private mainArea: MainArea;
  private statusBar: StatusBar;

  constructor(storage: Storage) {
    this.storage = storage;
    this.state = loadState(storage);

    this.el = document.createElement('div');
    this.el.className = 'workspace';

    this.ribbon = new Ribbon();
    this.ribbon.addIcon({
      id: 'demo',
      label: 'Demo',
      onClick: () => console.log('ribbon demo icon clicked'),
    });

    this.leftSidebar = new Sidebar({
      side: 'left',
      tabs: [
        { id: 'files', label: 'Files', placeholderText: '占位内容区 - 文件树尚未接入' },
        { id: 'search', label: 'Search', placeholderText: '占位内容区 - 搜索尚未接入' },
      ],
      initial: this.state.leftSidebar,
      onChange: (s) => {
        this.state.leftSidebar = s;
        this.persist();
      },
    });

    this.rightSidebar = new Sidebar({
      side: 'right',
      tabs: [
        { id: 'outline', label: 'Outline', placeholderText: '占位内容区 - 大纲尚未接入' },
        { id: 'backlinks', label: 'Backlinks', placeholderText: '占位内容区 - 反向链接尚未接入' },
      ],
      initial: this.state.rightSidebar,
      onChange: (s) => {
        this.state.rightSidebar = s;
        this.persist();
      },
    });

    this.mainArea = new MainArea({
      initialTabs: this.state.mainArea.tabs,
      initialActiveId: this.state.mainArea.activeTabId,
      onChange: (tabs, activeId) => console.log('main area tabs changed', tabs, activeId),
    });

    this.statusBar = new StatusBar();
    this.statusBar.setLeft('cnote workspace shell');
    this.statusBar.setRight('就绪');

    this.el.append(
      this.ribbon.el,
      this.leftSidebar.el,
      this.mainArea.el,
      this.rightSidebar.el,
      this.statusBar.el,
    );
  }

  private persist(): void {
    saveState(this.storage, this.state);
  }
}
```

- [ ] **Step 4: Manually verify**

Run: `npm run dev`, open the browser.
Expected: The main area shows one "Untitled" tab with a "×" and a "+" button next to it. Clicking "+" adds "Untitled 1", "Untitled 2", etc., and switches to the new tab (content pane updates to reference its title). Clicking a tab switches the active tab/content. Clicking "×" on a tab closes it and falls back to a neighboring tab (or "没有打开的标签页" if none remain). Reloading loses the tabs for now (persistence isn't wired until Task 11).

- [ ] **Step 5: Commit**

```bash
git add src/workspace/MainArea.ts src/workspace/workspace.css src/workspace/Workspace.ts
git commit -m "Add MainArea tab-strip skeleton"
```

---

### Task 11: MainArea persistence

**Files:**
- Modify: `src/workspace/Workspace.ts`

**Interfaces:**
- Consumes: `saveState`, `WorkspaceState['mainArea']` from `src/workspace/state.ts`.

- [ ] **Step 1: Save main-area tab changes through the same persistence path**

Modify `src/workspace/Workspace.ts` — change only the `mainArea` construction inside the constructor:

```ts
    this.mainArea = new MainArea({
      initialTabs: this.state.mainArea.tabs,
      initialActiveId: this.state.mainArea.activeTabId,
      onChange: (tabs, activeId) => {
        this.state.mainArea = { tabs, activeTabId: activeId };
        this.persist();
      },
    });
```

(Leave every other line of the file exactly as Task 10 left it.)

- [ ] **Step 2: Manually verify end-to-end persistence**

Run: `npm run dev`, open the browser.
- Add two more tabs via "+", switch the active tab to the middle one, close the first tab.
- Reload the page.
Expected: The exact same set of remaining tabs reopens, with the same tab active. Check devtools → Local Storage → `cnote:workspace` and confirm the `mainArea` field matches what's on screen.

- [ ] **Step 3: Commit**

```bash
git add src/workspace/Workspace.ts
git commit -m "Wire MainArea tab state persistence through localStorage"
```

---

### Task 12: Remove leftover Vite template files and final verification

**Files:**
- Delete: `src/counter.ts`
- Delete: `src/style.css`
- Delete: `src/assets/hero.png`, `src/assets/typescript.svg`, `src/assets/vite.svg`
- Delete: `public/icons.svg`

**Interfaces:** none — this task only removes dead code left over from the original Vite scaffold; nothing in `src/workspace/` or `src/main.ts` references these files after Task 2.

- [ ] **Step 1: Confirm nothing still references the old template files**

Run: `grep -rn "counter\|style.css\|hero.png\|typescript.svg\|vite.svg\|icons.svg" src/ index.html`
Expected: no matches (Task 2's rewrite of `main.ts` already dropped every one of these imports).

- [ ] **Step 2: Delete the files**

```bash
git rm src/counter.ts src/style.css src/assets/hero.png src/assets/typescript.svg src/assets/vite.svg public/icons.svg
rmdir src/assets 2>/dev/null || true
```

- [ ] **Step 3: Run the full automated test suite**

Run: `npm test`
Expected: PASS — all `state.ts` tests green (unaffected by this cleanup).

- [ ] **Step 4: Run a TypeScript check**

Run: `npx tsc --noEmit`
Expected: no errors (this also confirms `noUnusedLocals`, `noUnusedParameters`, and `erasableSyntaxOnly` are satisfied across every file written in Tasks 1–11).

- [ ] **Step 5: Full manual end-to-end verification**

Run: `npm run dev`, open the browser, and walk through the spec's verification checklist in one pass:
- Collapse and expand both sidebars via their header "«" button.
- Drag-resize both sidebars and confirm they clamp at 200px and 600px.
- Add, switch, and close tabs in the main tab-strip.
- Click the ribbon's demo icon and confirm the console log fires.
- Reload the page and confirm sidebar widths, collapsed state, active sidebar tabs, and main-area tabs are all restored exactly as left.

Expected: every behavior above works with no console errors.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "Remove leftover Vite template scaffold files"
```
