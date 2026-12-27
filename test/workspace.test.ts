import assert from 'node:assert/strict'
import { test } from 'node:test'
import { File } from 'lucide'
import { EditableFileView, FileView } from '../src/components/FileView.ts'
import { View } from '../src/components/View.ts'
import {
  activateTab,
  activateWorkspaceState,
  addWorkspaceState,
  buildDefaultRootState,
  clamp,
  collectActiveLeafIds,
  createLeaf,
  createSplit,
  createTabs,
  DEFAULT_WORKSPACE_NAME,
  findFirstTabs,
  findLeaf,
  findLeafOwner,
  findTabsNode,
  getActiveWorkspace,
  insertLeafIntoTabs,
  loadState,
  PLACEHOLDER_VIEW_TYPE,
  removeLeaf,
  removeWorkspaceState,
  reorderTab,
  resizeSplit,
  SIDEBAR_COLLAPSE_THRESHOLD,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  splitTabs,
  STORAGE_KEY,
  updateLeaf,
} from '../src/workspace/model.ts'
import { WorkspaceLeaf } from '../src/workspace/runtime.ts'
import { Workspace } from '../src/workspace/workspace.ts'

globalThis.document ??= {
  createElement: () => ({
    className: '',
    classList: { toggle() {}, add() {}, remove() {} },
    dataset: {},
    hidden: false,
    addEventListener() {},
    append() {},
    appendChild() {},
    insertBefore() {},
    removeAttribute() {},
    replaceChildren() {},
    setAttribute() {},
  }),
  createElementNS: () => ({
    append() {},
    appendChild() {},
    setAttribute() {},
  }),
}

class TestFileView extends FileView {
  destroyed = false

  getViewType(): string {
    return 'canvas'
  }

  protected onLoadFile(): void {}

  override onClose(): void {
    this.destroyed = true
    super.onClose()
  }
}

class TestEditableFileView extends EditableFileView {
  destroyed = false
  dirty = false

  getViewType(): string {
    return 'canvas'
  }

  protected onLoadFile(): void {}
  save(): void {}
  isDirty(): boolean {
    return this.dirty
  }

  waitForSave(operation: () => Promise<void>): Promise<void> {
    return this.runWithSaveStatus(operation)
  }

  override onClose(): void {
    this.destroyed = true
    super.onClose()
  }
}

function leaf(title) {
  return createLeaf({ type: 'placeholder', title, state: null })
}

test('createLeaf produces a unique-id leaf carrying its view payload', () => {
  const a = leaf('Files')
  const b = leaf('Files')
  assert.equal(a.type, 'leaf')
  assert.deepEqual(a.view, { type: 'placeholder', title: 'Files', state: null })
  assert.notEqual(a.id, b.id)
})

test('createTabs activates the first leaf; createSplit assigns equal sizes', () => {
  const l = leaf('A')
  const tabs = createTabs([l])
  assert.equal(tabs.activeId, l.id)
  const split = createSplit('horizontal', [tabs, createTabs([leaf('B')])])
  assert.deepEqual(split.sizes, [0.5, 0.5])
})

test('findTabsNode / findLeafOwner / findLeaf / findFirstTabs locate nodes in nested trees', () => {
  const lA = leaf('A')
  const lB = leaf('B')
  const tabsA = createTabs([lA])
  const tabsB = createTabs([lB])
  const root = createSplit('horizontal', [
    tabsA,
    createSplit('vertical', [tabsB, createTabs([leaf('C')])]),
  ])
  assert.equal(findTabsNode(root, tabsB.id), tabsB)
  assert.equal(findTabsNode(root, 'missing'), null)
  assert.equal(findLeafOwner(root, lB.id), tabsB)
  assert.equal(findLeaf(root, lB.id), lB)
  assert.equal(findLeaf(root, 'missing'), null)
  assert.equal(findFirstTabs(root), tabsA)
})

test('removeLeaf drops the leaf, reassigns active, prunes empties, collapses single-child splits, renormalizes sizes', () => {
  const lA = leaf('A')
  const lB = leaf('B')
  const twoTabs = createTabs([lA, lB])
  const afterDrop = removeLeaf(twoTabs, lA.id)
  assert.equal(afterDrop.children.length, 1)
  assert.equal(afterDrop.activeId, lB.id)

  const lC = leaf('C')
  const root3 = createSplit('horizontal', [
    createTabs([lA]),
    createTabs([lB]),
    createTabs([lC]),
  ])
  const pruned = removeLeaf(root3, lA.id)
  assert.equal(pruned.children.length, 2)
  assert.ok(Math.abs(pruned.sizes[0] - 0.5) < 1e-9)

  const root2 = createSplit('horizontal', [createTabs([lA]), createTabs([lB])])
  const collapsed = removeLeaf(root2, lA.id)
  assert.equal(collapsed.type, 'tabs')

  assert.equal(removeLeaf(createTabs([lA]), lA.id), null)
})

test('insertLeafIntoTabs inserts at index and activates', () => {
  const lA = leaf('A')
  const lC = leaf('C')
  const tabs = createTabs([lA, lC])
  const lB = leaf('B')
  const result = insertLeafIntoTabs(tabs, tabs.id, lB, 1)
  assert.deepEqual(
    result.children.map((l) => l.id),
    [lA.id, lB.id, lC.id],
  )
  assert.equal(result.activeId, lB.id)
})

test('splitTabs wraps the target, ordering by edge and choosing direction', () => {
  const existing = createTabs([leaf('E')])
  const moved = leaf('M')
  const right = splitTabs(existing, existing.id, 'right', moved)
  assert.equal(right.direction, 'horizontal')
  assert.equal(right.children[0].id, existing.id)
  assert.equal(right.children[1].children[0].id, moved.id)
  const top = splitTabs(existing, existing.id, 'top', moved)
  assert.equal(top.direction, 'vertical')
  assert.equal(top.children[0].children[0].id, moved.id)
})

test('reorderTab moves within a group; resizeSplit replaces sizes; activateTab targets one group', () => {
  const lA = leaf('A')
  const lB = leaf('B')
  const lC = leaf('C')
  const tabs = createTabs([lA, lB, lC])
  const reordered = reorderTab(tabs, tabs.id, lA.id, 3)
  assert.deepEqual(
    reordered.children.map((l) => l.id),
    [lB.id, lC.id, lA.id],
  )

  const split = createSplit('horizontal', [createTabs([lA]), createTabs([lB])])
  assert.deepEqual(resizeSplit(split, split.id, [0.3, 0.7]).sizes, [0.3, 0.7])

  const tabsB = createTabs([lB, lC])
  const root = createSplit('horizontal', [createTabs([lA]), tabsB])
  const activated = activateTab(root, tabsB.id, lC.id)
  assert.equal(activated.children[1].activeId, lC.id)
  assert.equal(activated.children[0].activeId, lA.id)
  assert.deepEqual(collectActiveLeafIds(activated), [lA.id, lC.id])
})

test('updateLeaf patches only the target leaf view', () => {
  const lA = leaf('A')
  const lB = leaf('B')
  const root = createSplit('horizontal', [createTabs([lA]), createTabs([lB])])
  const updated = updateLeaf(root, lB.id, { title: 'B2', state: { x: 1 } })
  assert.equal(findLeaf(updated, lB.id).view.title, 'B2')
  assert.deepEqual(findLeaf(updated, lB.id).view.state, { x: 1 })
  assert.equal(findLeaf(updated, lB.id).view.type, 'placeholder')
  assert.equal(findLeaf(updated, lA.id).view.title, 'A')
})

class MemoryStorage {
  store = new Map()
  getItem(key) {
    return this.store.has(key) ? this.store.get(key) : null
  }
  setItem(key, value) {
    this.store.set(key, value)
  }
}

class FlushableMemoryStorage extends MemoryStorage {
  flushes = 0

  flush() {
    this.flushes += 1
  }
}

test('clamp restricts to range', () => {
  assert.equal(clamp(250, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH), 250)
  assert.equal(clamp(50, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH), 200)
  assert.equal(clamp(9999, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH), 600)
})

test('buildDefaultRootState shape: default workspace, placeholder leaves', () => {
  const root = buildDefaultRootState()
  assert.equal(root.active, DEFAULT_WORKSPACE_NAME)
  const ws = root.workspaces[DEFAULT_WORKSPACE_NAME]
  assert.equal(ws.left.width, 300)
  assert.equal(
    findFirstTabs(ws.main.root).children[0].view.type,
    PLACEHOLDER_VIEW_TYPE,
  )
  assert.equal(findFirstTabs(ws.main.root).children[0].view.title, 'Untitled')
})

test('loadState falls back to defaults on empty / invalid JSON / invalid shape', () => {
  assert.equal(loadState(new MemoryStorage()).active, DEFAULT_WORKSPACE_NAME)
  const bad = new MemoryStorage()
  bad.setItem(STORAGE_KEY, '{nope')
  assert.equal(loadState(bad).active, DEFAULT_WORKSPACE_NAME)
  const wrongShape = new MemoryStorage()
  wrongShape.setItem(
    STORAGE_KEY,
    JSON.stringify({ workspaces: {}, active: 'x' }),
  )
  assert.equal(loadState(wrongShape).active, DEFAULT_WORKSPACE_NAME)
})

test('loadState restores persisted workspace state', () => {
  const storage = new MemoryStorage()
  const modified = activateWorkspaceState(
    addWorkspaceState(buildDefaultRootState(), 'work'),
    DEFAULT_WORKSPACE_NAME,
  )
  storage.setItem(STORAGE_KEY, JSON.stringify(modified))
  assert.deepEqual(loadState(storage), modified)
})

test('workspace CRUD pure functions', () => {
  const base = buildDefaultRootState()
  assert.equal(
    getActiveWorkspace(base),
    base.workspaces[DEFAULT_WORKSPACE_NAME],
  )

  const withWork = addWorkspaceState(base, 'work')
  assert.equal(withWork.active, 'work')
  assert.throws(() => addWorkspaceState(withWork, 'work'))
  assert.throws(() => addWorkspaceState(withWork, ''))

  assert.equal(
    activateWorkspaceState(withWork, DEFAULT_WORKSPACE_NAME).active,
    DEFAULT_WORKSPACE_NAME,
  )
  assert.throws(() => activateWorkspaceState(base, 'missing'))

  const deleted = removeWorkspaceState(withWork, 'work')
  assert.ok(!('work' in deleted.workspaces))
  assert.equal(deleted.active, DEFAULT_WORKSPACE_NAME)
  assert.throws(() => removeWorkspaceState(base, DEFAULT_WORKSPACE_NAME))
})

function makeWs() {
  const storage = new MemoryStorage()
  return { ws: new Workspace(storage), storage }
}

test('file clicks reuse a clean same-type main view even when a sidebar has focus', async () => {
  const { ws } = makeWs()
  ws.attachApp({ vault: { on: () => () => {}, watchFile: () => () => {}, getEntry: () => null } } as never)
  ws.registerFileViewType('canvas', 'canvas')
  ws.registerView('canvas', leaf => new TestEditableFileView(leaf))
  const first = await ws.openFile('a.canvas')
  const view = ws.getOrCreateViewInstance(first.id) as TestEditableFileView
  const sidebar = ws.createLeaf({ type: 'file-tree', title: 'Files' }, { region: 'left' })
  ws.setActiveLeaf(sidebar)
  const next = await ws.openFile('b.canvas')
  assert.equal(next.id, first.id)
  assert.equal(ws.activeLeaf?.id, first.id)
  assert.equal(ws.getViewOfLeaf(first.id), view)
  assert.equal(view.destroyed, false)
  assert.equal(first.canGoBack(), true)
  first.setPinned(true)
  const pinnedReplacement = await ws.openFile('c.canvas')
  assert.notEqual(pinnedReplacement.id, first.id)
  const dirty = ws.getOrCreateViewInstance(pinnedReplacement.id) as TestEditableFileView
  dirty.dirty = true
  ws.setViewCacheLimit(0)
  const clean = await ws.openFile('d.canvas')
  assert.notEqual(clean.id, pinnedReplacement.id)
  assert.equal(dirty.destroyed, false)
  assert.equal(pinnedReplacement.getViewState()?.state.path, 'c.canvas')
  ws.registerFileViewType('pdf', 'pdf')
  assert.notEqual((await ws.openFile('other.pdf')).id, clean.id)
  assert.notEqual((await ws.openFile('e.canvas')).id, clean.id)
  assert.equal(clean.getViewState()?.state.path, 'd.canvas')
  assert.notEqual((await ws.openFile('new.canvas', true)).id, clean.id)
})

test('an in-flight save prevents automatic tab reuse even when dirty is already clear', async () => {
  const { ws } = makeWs()
  ws.attachApp({ vault: { on: () => () => {}, watchFile: () => () => {}, getEntry: () => null } } as never)
  ws.registerFileViewType('canvas', 'canvas')
  ws.registerView('canvas', leaf => new TestEditableFileView(leaf))
  const first = await ws.openFile('saving.canvas')
  const view = ws.getOrCreateViewInstance(first.id) as TestEditableFileView
  let finish!: () => void
  const pending = view.waitForSave(() => new Promise<void>(resolve => { finish = resolve }))
  assert.equal(view.canReplaceContent(), false)
  assert.notEqual((await ws.openFile('next.canvas')).id, first.id)
  finish()
  await pending
  assert.equal(view.canReplaceContent(), true)
})

test('reuse considers all visible splits and sidebars, preferring the last focused file', async () => {
  const { ws } = makeWs()
  const first = await ws.openFile('first.md')
  const second = await ws.openFile('second.md', 'split')
  const sidebar = await ws.openFile('sidebar.md', { region: 'right' })
  const tools = ws.createLeaf({ type: 'file-tree', title: 'Files' }, { region: 'left' })
  ws.setActiveLeaf(first.id)
  ws.setActiveLeaf(tools)
  assert.equal((await ws.openFile('replacement.md')).id, first.id)
  assert.equal(second.getViewState()?.state.path, 'second.md')
  ws.setActiveLeaf(sidebar.id)
  ws.setActiveLeaf(tools)
  assert.equal((await ws.openFile('sidebar-replacement.md')).id, sidebar.id)
})

test('background tabs and collapsed sidebar pages are never replaced by ordinary file opens', async () => {
  const { ws } = makeWs()
  const hidden = await ws.openFile('hidden.md')
  const foreground = await ws.openFile('foreground.md', true)
  foreground.setPinned(true)
  const sidebar = await ws.openFile('collapsed.md', { region: 'right' })
  ws.setSidebarWidth('right', 0)
  ws.setActiveLeaf(foreground.id)
  const next = await ws.openFile('new.md')
  assert.notEqual(next.id, hidden.id)
  assert.notEqual(next.id, sidebar.id)
  assert.notEqual(next.id, foreground.id)
  assert.equal(hidden.getViewState()?.state.path, 'hidden.md')
  assert.equal(sidebar.getViewState()?.state.path, 'collapsed.md')
})

test('registered FileViews expose a normalized view state to embeds', () => {
  const { ws } = makeWs()
  const changes = []
  ws.attachApp({
    vault: { on: () => () => {}, watchFile: () => () => {}, getEntry: () => null },
  } as never)
  ws.on('file-view-registry-change', () => changes.push(true))
  ws.registerView('canvas', (runtimeLeaf) => new TestFileView(runtimeLeaf))
  const unregisterType = ws.registerFileViewType('canvas', 'canvas')

  const before = ws.listLeaves().length
  const preview = ws.createFileView('boards/plan.canvas', () => {})

  assert.ok(preview instanceof TestFileView)
  assert.equal(preview.file, 'boards/plan.canvas')
  assert.deepEqual(preview.getState(), {
    path: 'boards/plan.canvas',
    mode: 'view',
    embedded: true,
  })
  assert.equal(ws.getRegisteredFileViewType('boards/plan.canvas'), 'canvas')
  assert.equal(ws.getFileDisplayViewType('boards/plan.canvas'), 'canvas')
  assert.equal(ws.getRegisteredFileViewType('boards/plan.unknown'), null)
  assert.equal(ws.listLeaves().length, before)

  preview.destroy()
  assert.equal(preview.destroyed, true)
  ws.unregisterView('canvas')
  assert.equal(ws.getFileDisplayViewType('boards/plan.canvas'), null)
  unregisterType()
  assert.equal(ws.getRegisteredFileViewType('boards/plan.canvas'), null)
  assert.equal(changes.length, 4)
})

test('FileView classes expose their default mode before Leaf state arrives', () => {
  const { ws } = makeWs()
  ws.attachApp({
    vault: { on: () => () => {}, watchFile: () => () => {}, getEntry: () => null },
  } as never)
  const leaf = new WorkspaceLeaf(ws, 'detached-file-view')
  const readOnly = new TestFileView(leaf)
  const editable = new TestEditableFileView(leaf)

  assert.equal(readOnly.getMode(), 'view')
  assert.equal(editable.getMode(), 'edit')
  assert.deepEqual(editable.getState(), { mode: 'edit', embedded: false })
})

test('an editable file tab switches mode on the same View instance', async () => {
  const { ws, storage } = makeWs()
  ws.attachApp({
    vault: { on: () => () => {}, watchFile: () => () => {}, getEntry: () => null },
  } as never)
  ws.registerView(
    'canvas',
    (runtimeLeaf) => new TestEditableFileView(runtimeLeaf),
  )
  ws.registerFileViewType('canvas', 'canvas')
  const id = ws.createLeaf({
    type: 'canvas',
    title: 'Board.canvas',
    state: {
      path: 'Board.canvas',
      canvasViewport: { x: 10, y: 20, zoom: 1.5 },
    },
  })

  const editable = ws.getOrCreateViewInstance(id) as TestEditableFileView
  assert.ok(editable instanceof TestEditableFileView)
  assert.equal(editable.getMode(), 'edit')
  await ws.setLeafPreview(id, true)
  assert.equal(ws.getLeafById(id).view.state.mode, 'view')
  assert.deepEqual(ws.getLeafById(id).view.state.canvasViewport, {
    x: 10,
    y: 20,
    zoom: 1.5,
  })
  const preview = ws.getOrCreateViewInstance(id)
  assert.equal(preview, editable)
  assert.equal(editable.getMode(), 'view')
  assert.equal(editable.destroyed, false)
  assert.equal(new Workspace(storage).getLeafById(id).view.state.mode, 'view')

  await ws.setLeafPreview(id, false)
  assert.equal(editable.destroyed, false)
  assert.equal(ws.getLeafById(id).view.state.mode, 'edit')
  assert.equal(ws.getOrCreateViewInstance(id), editable)
  assert.equal(editable.getMode(), 'edit')
})

test('opening, closing, and activating leaves persist; save flushes only pending changes', async () => {
  const storage = new FlushableMemoryStorage()
  const ws = new Workspace(storage)
  const first = ws.createLeaf({ type: 'markdown', title: 'first' })
  const second = ws.createLeaf({ type: 'markdown', title: 'second' })

  ws.setActiveLeaf(first)
  assert.equal(new Workspace(storage).activeLeaf?.id, first)

  ws.closeLeaf(second)
  assert.equal(new Workspace(storage).getLeafById(second), null)

  const opened = await ws.openFile('opened.md')
  assert.deepEqual(new Workspace(storage).getLeafById(opened.id)?.view.state, {
    path: 'opened.md',
  })
  assert.equal(storage.flushes, 0)

  assert.equal(ws.getStatusText().save, '正在保存工作区…')
  assert.equal(await ws.save(), true)
  assert.equal(storage.flushes, 1)
  assert.match(ws.getStatusText().save, /^工作区已保存 /)

  assert.equal(await ws.save(), false)
  assert.equal(storage.flushes, 1)
})

function makeView(leaf, hooks = {}) {
  return new (class extends View {
    getState() {
      return hooks.getState?.() ?? leaf.getViewData()
    }
    getCachePolicy() {
      return hooks.cachePolicy ?? super.getCachePolicy()
    }
    setState(state) {
      hooks.setState?.(state)
    }
    onOpen() {
      hooks.onOpen?.()
    }
    onClose() {
      hooks.onClose?.()
    }
    onActivate() {
      hooks.onActivate?.()
    }
    onDeactivate() {
      hooks.onDeactivate?.()
    }
  })(leaf)
}

test('registerView rejects duplicate types', () => {
  const { ws } = makeWs()
  ws.registerView('markdown', (leaf) => makeView(leaf))
  assert.throws(() => ws.registerView('markdown', (leaf) => makeView(leaf)))
})

test('createLeaf default: appended to main active group and activated; emits active-leaf-change', () => {
  const { ws } = makeWs()
  const events = []
  ws.on('active-leaf-change', (leaf) => events.push(leaf?.id))
  const id = ws.createLeaf({
    type: 'markdown',
    title: 'a.md',
    state: { f: 'a' },
  })
  const mainTabs = findFirstTabs(ws.getRegionState('main').root)
  assert.equal(mainTabs.activeId, id)
  assert.deepEqual(ws.getLeafById(id).view, {
    type: 'markdown',
    title: 'a.md',
    state: { f: 'a' },
  })
  assert.deepEqual(events, [id])
})

test('createLeaf can target an explicit tabs position or split edge', () => {
  const { ws } = makeWs()
  const tabs = findFirstTabs(ws.getRegionState('left').root)
  const inserted = ws.createLeaf(
    { type: 'tool', title: 'inserted' },
    { tabsId: tabs.id, index: 1 },
  )
  assert.equal(
    findFirstTabs(ws.getRegionState('left').root).children[1].id,
    inserted,
  )

  const split = ws.createLeaf(
    { type: 'tool', title: 'split' },
    { tabsId: tabs.id, split: 'right' },
  )
  assert.equal(ws.getRegionState('left').root.type, 'split')
  assert.ok(findLeaf(ws.getRegionState('left').root, split))
})

test('createLeaf target {region} and {split}', () => {
  const { ws } = makeWs()
  const rightId = ws.createLeaf(
    { type: 'outline', title: 'o' },
    { region: 'right' },
  )
  assert.equal(findFirstTabs(ws.getRegionState('right').root).activeId, rightId)

  const splitId = ws.createLeaf(
    { type: 'markdown', title: 'b' },
    { split: 'right' },
  )
  const mainRoot = ws.getRegionState('main').root
  assert.equal(mainRoot.type, 'split')
  assert.equal(mainRoot.direction, 'horizontal')
  assert.equal(mainRoot.children[1].children[0].id, splitId)
})

test('lastActiveTabs: after a split, default createLeaf lands in the new group', () => {
  const { ws } = makeWs()
  const splitId = ws.createLeaf(
    { type: 'markdown', title: 'b' },
    { split: 'right' },
  )
  const next = ws.createLeaf({ type: 'markdown', title: 'c' })
  const mainRoot = ws.getRegionState('main').root
  const owner = findLeafOwner(mainRoot, next)
  assert.ok(owner.children.some((l) => l.id === splitId))
})

test('setActiveLeaf activates the tab, expands a collapsed sidebar, emits', () => {
  const { ws } = makeWs()
  const leftTabs = findFirstTabs(ws.getRegionState('left').root)
  const second = leftTabs.children[1]
  ws.getRegionState('left').collapsed = true
  const events = []
  ws.on('active-leaf-change', (leaf) => events.push(leaf?.id))
  ws.setActiveLeaf(second.id)
  assert.equal(
    findFirstTabs(ws.getRegionState('left').root).activeId,
    second.id,
  )
  assert.equal(ws.getRegionState('left').collapsed, false)
  assert.deepEqual(events, [second.id])
})

test('focusing an already visible leaf updates global activity without rerendering its region', () => {
  const { ws } = makeWs()
  const mainId = findFirstTabs(ws.getRegionState('main').root).activeId
  const leftId = findFirstTabs(ws.getRegionState('left').root).activeId
  ws.setActiveLeaf(leftId)
  const changes = []
  ws.on('layout-change', (change) => changes.push(change.parts))

  ws.setActiveLeaf(mainId)

  assert.equal(ws.activeLeaf?.id, mainId)
  assert.deepEqual(changes, [[]])
})

test('revealLeaf loads and shows a sidebar leaf without stealing the active editor', async () => {
  const { ws } = makeWs()
  let opened = 0
  ws.registerView('placeholder', (leaf) =>
    makeView(leaf, { onOpen: () => opened += 1 }))
  const editorId = ws.createLeaf({ type: 'markdown', title: 'note' })
  const editor = ws.getOrCreateRuntimeLeaf(editorId)
  const leftTabs = findFirstTabs(ws.getRegionState('left').root)
  const targetId = leftTabs.children[1].id
  ws.getRegionState('left').collapsed = true

  await ws.revealLeaf(targetId)

  assert.equal(findFirstTabs(ws.getRegionState('left').root).activeId, targetId)
  assert.equal(ws.getRegionState('left').collapsed, false)
  assert.equal(ws.activeLeaf, editor)
  assert.ok(ws.getViewOfLeaf(targetId))
  assert.equal(opened, 1)
})

test('closeLeaf destroys the instance and removes the leaf; last leaf is a no-op', () => {
  const { ws } = makeWs()
  let destroyed = 0
  ws.registerView('markdown', (leaf) =>
    makeView(leaf, {
      onClose: () => {
        destroyed += 1
      },
    }),
  )
  const id = ws.createLeaf({ type: 'markdown', title: 'a' })
  ws.getOrCreateViewInstance(id)
  ws.closeLeaf(id)
  assert.equal(destroyed, 1)
  assert.equal(ws.getLeafById(id), null)

  const only = findFirstTabs(ws.getRegionState('main').root).children[0]
  ws.closeLeaf(only.id)
  assert.ok(ws.getLeafById(only.id)) // still there
})

test('WorkspaceLeaf closes sibling tabs or only tabs to its right', () => {
  const ws = new Workspace(new MemoryStorage())
  const first = ws.getLeaf(false)
  first.setTitle('A')
  const second = ws.getLeaf('tab')
  second.setTitle('B')
  const third = ws.getLeaf('tab')
  third.setTitle('C')

  assert.equal(second.hasOtherTabs(), true)
  assert.equal(second.hasTabsToRight(), true)
  second.closeTabsToRight()
  assert.deepEqual(ws.getSiblingLeafIds(second.id), [first.id, second.id])
  assert.equal(second.hasTabsToRight(), false)

  second.closeOtherTabs()
  assert.deepEqual(ws.getSiblingLeafIds(second.id), [second.id])
  assert.equal(second.hasOtherTabs(), false)
})

test('setLeafTitle updates the leaf and persists', () => {
  const { ws, storage } = makeWs()
  const id = ws.createLeaf({ type: 'markdown', title: 'old' })
  ws.setLeafTitle(id, 'new')
  assert.equal(ws.getLeafById(id).view.title, 'new')
  const reloaded = new Workspace(storage)
  assert.equal(reloaded.getLeafById(id).view.title, 'new')
})

test('updateLeafView updates persisted state and an existing view instance', () => {
  const { ws } = makeWs()
  const states = []
  let destroyed = 0
  ws.registerView('markdown', (leaf) =>
    makeView(leaf, {
      setState: (state) => states.push(state),
      onClose: () => {
        destroyed += 1
      },
    }),
  )
  const id = ws.createLeaf({
    type: 'markdown',
    title: 'a.md',
    state: { path: 'a.md' },
  })
  ws.getOrCreateViewInstance(id)
  ws.updateLeafView(id, {
    type: 'image',
    title: 'a.png',
    state: { path: 'a.png' },
  })
  assert.deepEqual(ws.getLeafById(id).view, {
    type: 'image',
    title: 'a.png',
    state: { path: 'a.png' },
  })
  assert.deepEqual(states, [{ path: 'a.md' }])
  assert.equal(destroyed, 1)
})

test('getOrCreateViewInstance: lazy, cached, calls setState, null when unregistered', () => {
  const { ws } = makeWs()
  const stateCalls = []
  let created = 0
  ws.registerView('markdown', (handle) => {
    created += 1
    return makeView(handle, {
      setState: (s) => stateCalls.push([handle.id, s]),
    })
  })
  const id = ws.createLeaf({ type: 'markdown', title: 'a', state: { f: 1 } })
  const inst1 = ws.getOrCreateViewInstance(id)
  const inst2 = ws.getOrCreateViewInstance(id)
  assert.equal(inst1, inst2)
  assert.equal(created, 1)
  assert.deepEqual(stateCalls, [[id, { f: 1 }]])

  const phId = findFirstTabs(ws.getRegionState('left').root).children[0].id
  assert.equal(ws.getOrCreateViewInstance(phId), null)
})

test('view runtime moves through deferred, active, and cached states', () => {
  const { ws } = makeWs()
  ws.registerView('tool', (leaf) => makeView(leaf))
  const first = ws.createLeaf({ type: 'tool', title: 'first' })
  assert.equal(ws.getViewRuntimeState(first), 'deferred')

  ws.getOrCreateViewInstance(first)
  assert.equal(ws.getViewRuntimeState(first), 'active')

  ws.createLeaf({ type: 'tool', title: 'second' })
  assert.equal(ws.getViewRuntimeState(first), 'cached')
})

test('LRU eviction snapshots state before returning a view to deferred', () => {
  const { ws, storage } = makeWs()
  ws.setViewCacheLimit(0)
  ws.registerView('editor', (leaf) =>
    makeView(leaf, {
      cachePolicy: 'lru',
      getState: () => ({ cursor: 7 }),
    }),
  )
  const first = ws.createLeaf({
    type: 'editor',
    title: 'first',
    state: { cursor: 0 },
  })
  ws.getOrCreateViewInstance(first)
  ws.createLeaf({ type: 'editor', title: 'second' })

  assert.equal(ws.getViewRuntimeState(first), 'deferred')
  assert.deepEqual(ws.getLeafById(first).view.state, { cursor: 7 })
  assert.deepEqual(new Workspace(storage).getLeafById(first).view.state, {
    cursor: 7,
  })
})

test('destroy-on-deactivate snapshots and destroys immediately', () => {
  const { ws } = makeWs()
  let closed = 0
  ws.registerView('heavy', (leaf) =>
    makeView(leaf, {
      cachePolicy: 'destroy-on-deactivate',
      getState: () => ({ page: 3 }),
      onClose: () => {
        closed += 1
      },
    }),
  )
  const first = ws.createLeaf({ type: 'heavy', title: 'first' })
  ws.getOrCreateViewInstance(first)
  ws.createLeaf({ type: 'heavy', title: 'second' })

  assert.equal(closed, 1)
  assert.equal(ws.getViewRuntimeState(first), 'deferred')
  assert.deepEqual(ws.getLeafById(first).view.state, { page: 3 })
})

test('view activation follows the active tab without creating hidden views', () => {
  const { ws } = makeWs()
  const activations = []
  const deactivations = []
  ws.registerView('markdown', (leaf) =>
    makeView(leaf, {
      onActivate: () => activations.push(leaf.id),
      onDeactivate: () => deactivations.push(leaf.id),
    }),
  )
  const first = ws.createLeaf({ type: 'markdown', title: 'first' })
  const second = ws.createLeaf({ type: 'markdown', title: 'second' })
  ws.getOrCreateViewInstance(first)
  ws.getOrCreateViewInstance(second)
  assert.deepEqual(activations, [second])
  ws.setActiveLeaf(first)
  assert.deepEqual(deactivations, [second])
  assert.deepEqual(activations, [second, first])
})

test('Obsidian-style activeLeaf and getActiveViewOfType follow focused leaf', () => {
  const { ws } = makeWs()
  class TestView extends View {}
  ws.registerView('test-view', (leaf) => new TestView(leaf))
  const first = ws.createLeaf({ type: 'test-view', title: 'first' })
  const second = ws.createLeaf({ type: 'test-view', title: 'second' })
  ws.getOrCreateViewInstance(first)
  const secondView = ws.getOrCreateViewInstance(second)
  assert.equal(ws.activeLeaf.id, second)
  assert.equal(ws.activeLeaf.getView(), secondView)
  assert.equal(ws.getActiveViewOfType(TestView), secondView)
  ws.activeLeaf.setActive()
  ws.setActiveLeaf(first)
  assert.equal(ws.activeLeaf.id, first)
  assert.equal(ws.getActiveViewOfType(TestView), ws.getViewOfLeaf(first))
})

test('Obsidian-style getLeaf selects active leaf or creates tab/split leaves', () => {
  const { ws } = makeWs()
  const current = ws.activeLeaf
  assert.equal(ws.getLeaf(false).id, current.id)

  const tab = ws.getLeaf('tab')
  assert.equal(ws.activeLeaf.id, tab.id)
  assert.equal(ws.getLeafById(tab.id).view.type, PLACEHOLDER_VIEW_TYPE)

  const split = ws.getLeaf('split')
  assert.equal(ws.activeLeaf.id, split.id)
  assert.equal(ws.getRegionState('main').root.type, 'split')
})

test('WorkspaceLeaf.setViewState replaces only the view descriptor', () => {
  const { ws } = makeWs()
  const leaf = ws.getLeaf('tab')
  leaf.setViewState({
    type: 'calendar',
    title: 'Calendar',
    state: { month: '2026-07' },
  })
  assert.deepEqual(ws.getLeafById(leaf.id).view, {
    type: 'calendar',
    title: 'Calendar',
    state: { month: '2026-07' },
  })
})

test('WorkspaceLeaf keeps independent backward and forward navigation history', () => {
  const { ws } = makeWs()
  const leaf = ws.getLeaf(false)
  leaf.navigate({ type: 'markdown', title: 'a.md', state: { path: 'a.md' } })
  leaf.navigate({ type: 'markdown', title: 'b.md', state: { path: 'b.md' } })
  leaf.navigate({ type: 'image', title: 'c.png', state: { path: 'c.png' } })

  assert.equal(leaf.canGoBack(), true)
  assert.equal(leaf.canGoForward(), false)
  assert.equal(leaf.goBack(), true)
  assert.equal(leaf.getViewState()?.state?.path, 'b.md')
  assert.equal(leaf.goBack(), true)
  assert.equal(leaf.getViewState()?.state?.path, 'a.md')
  assert.equal(leaf.canGoBack(), false)
  assert.equal(leaf.goForward(), true)
  assert.equal(leaf.getViewState()?.state?.path, 'b.md')

  leaf.navigate({ type: 'markdown', title: 'd.md', state: { path: 'd.md' } })
  assert.equal(leaf.canGoForward(), false)
})

test('WorkspaceLeaf persists pinned/group metadata but keeps ephemeral state in memory', () => {
  const { ws, storage } = makeWs()
  const leaf = ws.getLeaf('tab')
  leaf.setPinned(true)
  leaf.setGroup('research')
  leaf.setEphemeralState({ scroll: 42 })

  assert.equal(leaf.isPinned(), true)
  assert.equal(leaf.getGroup(), 'research')
  assert.deepEqual(leaf.getEphemeralState(), { scroll: 42 })
  assert.notEqual(ws.getLeaf(false).id, leaf.id) // pinned leaf is not replaced

  const reloaded = new Workspace(storage)
  const restored = new WorkspaceLeaf(reloaded, leaf.id)
  assert.equal(restored.isPinned(), true)
  assert.equal(restored.getGroup(), 'research')
  assert.equal(restored.getEphemeralState(), null)
})

test('WorkspaceLeaf exposes its view state and title through the tree', () => {
  const { ws } = makeWs()
  let handleRef
  ws.registerView('markdown', (handle) => {
    handleRef = handle
    return makeView(handle)
  })
  const id = ws.createLeaf({ type: 'markdown', title: 't1' })
  ws.getOrCreateViewInstance(id)
  assert.equal(handleRef.getViewType(), 'markdown')
  assert.deepEqual(handleRef.getViewState(), {
    type: 'markdown',
    title: 't1',
    state: null,
  })
  assert.deepEqual(handleRef.getViewData(), null)
  assert.equal(handleRef.getTitle(), 't1')
  handleRef.setTitle('t2')
  assert.equal(ws.getLeafById(id).view.title, 't2')
  handleRef.setViewData({ path: 't2.md' })
  assert.deepEqual(ws.getLeafById(id).view.state, { path: 't2.md' })
})

test('WorkspaceLeaf persists view state without harvesting every view', () => {
  const { ws, storage } = makeWs()
  let leafRef
  const changes = []
  ws.on('layout-change', (change) => changes.push(change.parts))
  ws.registerView('markdown', (leaf) => {
    leafRef = leaf
    return makeView(leaf)
  })
  const id = ws.createLeaf({ type: 'markdown', title: 'a', state: { pos: 0 } })
  ws.getOrCreateViewInstance(id)
  const changesBeforeViewData = changes.length
  leafRef.setViewData({ pos: 42 })
  assert.equal(changes.length, changesBeforeViewData)
  const reloaded = new Workspace(storage)
  assert.deepEqual(reloaded.getLeafById(id).view.state, { pos: 42 })
})

test('on() returns an unsubscribe function', () => {
  const { ws } = makeWs()
  let layouts = 0
  const off = ws.on('layout-change', () => {
    layouts += 1
  })
  ws.createLeaf({ type: 'x', title: 'a' })
  const after = layouts
  off()
  ws.createLeaf({ type: 'x', title: 'b' })
  assert.equal(layouts, after)
})

test('addPlaceholderLeaf appends Untitled N to the given group and activates it', () => {
  const { ws } = makeWs()
  const mainTabs = findFirstTabs(ws.getRegionState('main').root)
  ws.addPlaceholderLeaf(mainTabs.id)
  const after = findFirstTabs(ws.getRegionState('main').root)
  assert.equal(after.children.length, 2)
  assert.equal(after.children[1].view.title, 'Untitled 2')
  assert.equal(after.activeId, after.children[1].id)
})

test('moveLeaf reorders within the same group', () => {
  const { ws } = makeWs()
  const leftTabs = findFirstTabs(ws.getRegionState('left').root)
  const [first, second] = leftTabs.children
  ws.moveLeaf(first.id, leftTabs.id, 2)
  const after = findFirstTabs(ws.getRegionState('left').root)
  assert.deepEqual(
    after.children.map((l) => l.id),
    [second.id, first.id],
  )
})

test('moveLeaf moves across regions and leaves a placeholder in an emptied region', () => {
  const { ws } = makeWs()
  const leftTabs = findFirstTabs(ws.getRegionState('left').root)
  const mainTabs = findFirstTabs(ws.getRegionState('main').root)
  const moved = leftTabs.children[0]
  ws.moveLeaf(moved.id, mainTabs.id, 0)
  assert.equal(
    findFirstTabs(ws.getRegionState('main').root).children[0].id,
    moved.id,
  )
  assert.equal(findFirstTabs(ws.getRegionState('left').root).children.length, 1)

  const rightTabs = findFirstTabs(ws.getRegionState('right').root)
  // right region still has 2 leaves; moving its last leaf leaves a placeholder.
  ws.moveLeaf(rightTabs.children[0].id, mainTabs.id, 0)
  const lastRight = findFirstTabs(ws.getRegionState('right').root).children[0]
  ws.moveLeaf(lastRight.id, mainTabs.id, 0)
  assert.equal(
    findFirstTabs(ws.getRegionState('main').root).children[0].id,
    lastRight.id,
  )
  const rightPlaceholder = findFirstTabs(ws.getRegionState('right').root)
    .children[0]
  assert.equal(rightPlaceholder.view.type, PLACEHOLDER_VIEW_TYPE)
  assert.notEqual(rightPlaceholder.id, lastRight.id)
})

test('splitLeaf can move the last leaf out of a sidebar region', () => {
  const { ws } = makeWs()
  const leftTabs = findFirstTabs(ws.getRegionState('left').root)
  const mainTabs = findFirstTabs(ws.getRegionState('main').root)
  ws.moveLeaf(leftTabs.children[0].id, mainTabs.id, 0)

  const lastLeft = findFirstTabs(ws.getRegionState('left').root).children[0]
  ws.splitLeaf(lastLeft.id, mainTabs.id, 'right')

  assert.ok(findLeaf(ws.getRegionState('main').root, lastLeft.id))
  assert.equal(
    findFirstTabs(ws.getRegionState('left').root).children[0].view.type,
    PLACEHOLDER_VIEW_TYPE,
  )
})

test('splitLeaf extracts a leaf and splits the target group', () => {
  const { ws } = makeWs()
  const leftTabs = findFirstTabs(ws.getRegionState('left').root)
  const mainTabs = findFirstTabs(ws.getRegionState('main').root)
  const moved = leftTabs.children[1]
  ws.splitLeaf(moved.id, mainTabs.id, 'right')
  const mainRoot = ws.getRegionState('main').root
  assert.equal(mainRoot.type, 'split')
  assert.equal(mainRoot.children[1].children[0].id, moved.id)
  assert.equal(findFirstTabs(ws.getRegionState('left').root).children.length, 1)
})

test('resizeSplitIn: persist=false re-renders without saving; persist=true saves', () => {
  const { ws, storage } = makeWs()
  ws.createLeaf({ type: 'x', title: 'b' }, { split: 'right' })
  const split = ws.getRegionState('main').root
  const savedBefore = storage.getItem(STORAGE_KEY)
  let layouts = 0
  ws.on('layout-change', () => {
    layouts += 1
  })
  ws.resizeSplitIn('main', split.id, [0.3, 0.7], false)
  assert.equal(layouts, 1)
  assert.equal(storage.getItem(STORAGE_KEY), savedBefore)
  ws.resizeSplitIn('main', split.id, [0.3, 0.7], true)
  assert.notEqual(storage.getItem(STORAGE_KEY), savedBefore)
  assert.deepEqual(ws.getRegionState('main').root.sizes, [0.3, 0.7])
})

test('setSidebarWidth clamps and collapses below the snap threshold', () => {
  const { ws, storage } = makeWs()
  ws.setSidebarWidth('left', 9999)
  assert.equal(ws.getRegionState('left').width, 600)
  ws.setSidebarWidth('left', SIDEBAR_COLLAPSE_THRESHOLD)
  assert.equal(ws.getRegionState('left').collapsed, true)
  assert.equal(ws.getRegionState('left').width, 600)
  ws.setSidebarWidth('left', 250)
  assert.equal(ws.getRegionState('left').collapsed, false)
  assert.equal(ws.getRegionState('left').width, 250)
  ws.toggleSidebar('right')
  assert.equal(ws.getRegionState('right').collapsed, true)
  ws.setRibbonItemHidden('workspaces', true)
  assert.equal(new Workspace(storage).getRibbonHiddenItems().workspaces, true)

  const savedBefore = storage.getItem(STORAGE_KEY)
  ws.setStatusBar('left', 'hello')
  assert.equal(ws.getStatusText().left, 'hello')
  assert.equal(storage.getItem(STORAGE_KEY), savedBefore)
})

test('workspace management: add/switch/delete; switching destroys view instances', () => {
  const { ws } = makeWs()
  let destroyed = 0
  ws.registerView('x', (leaf) =>
    makeView(leaf, {
      onClose: () => {
        destroyed += 1
      },
    }),
  )
  const id = ws.createLeaf({ type: 'x', title: 'a' })
  ws.getOrCreateViewInstance(id)

  ws.addWorkspace('work')
  assert.equal(ws.getActiveWorkspaceName(), 'work')
  assert.equal(destroyed, 1)
  assert.deepEqual(ws.getWorkspaceNames(), ['default', 'work'])
  assert.equal(ws.getLeafById(id), null) // fresh layout

  ws.switchWorkspace('default')
  assert.ok(ws.getLeafById(id)) // original layout restored

  ws.deleteWorkspace('work')
  assert.deepEqual(ws.getWorkspaceNames(), ['default'])
  assert.throws(() => ws.deleteWorkspace('default'))
})

test('switching workspaces preserves state written through WorkspaceLeaf', () => {
  const { ws } = makeWs()
  let leafRef
  ws.registerView('x', (leaf) => {
    leafRef = leaf
    return makeView(leaf)
  })
  const id = ws.createLeaf({ type: 'x', title: 'a', state: { pos: 0 } })
  ws.getOrCreateViewInstance(id)
  leafRef.setViewData({ pos: 7 })
  ws.addWorkspace('work')
  ws.switchWorkspace('default')
  assert.deepEqual(ws.getLeafById(id).view.state, { pos: 7 })
})

test('layout-change carries a scoped parts list per mutation', () => {
  const { ws } = makeWs()
  const changes = []
  ws.on('layout-change', (c) => changes.push(c.parts))

  ws.toggleSidebar('left')
  assert.deepEqual(changes.at(-1), ['left', 'ribbon'])

  ws.toggleSidebar('right')
  assert.deepEqual(changes.at(-1), ['right', 'main'])

  ws.setStatusBar('left', 'x')
  assert.deepEqual(changes.at(-1), ['statusbar'])

  const leftTabs = findFirstTabs(ws.getRegionState('left').root)
  const mainTabs = findFirstTabs(ws.getRegionState('main').root)
  ws.moveLeaf(leftTabs.children[0].id, mainTabs.id, 0)
  assert.deepEqual(changes.at(-1), ['left', 'main'])

  ws.addWorkspace('scoped-test')
  assert.equal(changes.at(-1), 'all')
})

test('listLeaves enumerates all leaves with their regions', () => {
  const { ws } = makeWs()
  const all = ws.listLeaves()
  assert.equal(all.length, 5) // Files/Search + Untitled + Outline/Backlinks
  assert.deepEqual(
    all.map((l) => [l.region, l.view.title]).sort(),
    [
      ['left', 'Files'],
      ['left', 'Search'],
      ['main', 'Untitled'],
      ['right', 'Backlinks'],
      ['right', 'Outline'],
    ].sort(),
  )
  const id = ws.createLeaf({
    type: 'markdown',
    title: 'x.md',
    state: { path: 'x.md' },
  })
  const found = ws.listLeaves().find((l) => l.id === id)
  assert.equal(found.region, 'main')
  assert.deepEqual(found.view.state, { path: 'x.md' })
})

test('registerView emits a non-persisting full layout-change', () => {
  const { ws, storage } = makeWs()
  const savedBefore = storage.getItem(STORAGE_KEY)
  const changes = []
  ws.on('layout-change', (c) => changes.push(c.parts))
  ws.registerView('late-view', (leaf) => makeView(leaf))
  assert.equal(changes.at(-1), 'all')
  assert.equal(storage.getItem(STORAGE_KEY), savedBefore)
})

test('registerView exposes tab icon metadata without creating a view', () => {
  const { ws } = makeWs()
  let created = 0
  ws.registerView(
    'icon-view',
    (leaf) => {
      created += 1
      return makeView(leaf)
    },
    File,
  )

  assert.equal(ws.getViewIcon('icon-view'), File)
  assert.equal(created, 0)
  ws.unregisterView('icon-view')
  assert.equal(ws.getViewIcon('icon-view'), null)
})

test('unregisterView destroys instances and falls back to placeholder until re-registered', () => {
  const { ws } = makeWs()
  let destroyed = 0
  ws.registerView('x', (leaf) =>
    makeView(leaf, {
      onClose: () => {
        destroyed += 1
      },
    }),
  )
  const id = ws.createLeaf({ type: 'x', title: 'a' })
  assert.ok(ws.getOrCreateViewInstance(id))
  ws.unregisterView('x')
  assert.equal(destroyed, 1)
  assert.equal(ws.getOrCreateViewInstance(id), null)
  ws.unregisterView('x') // 幂等：未注册时静默
  ws.registerView('x', (leaf) => makeView(leaf))
  assert.ok(ws.getOrCreateViewInstance(id)) // 重新注册后升级回来
})

test('addRibbonAction: list, duplicate throws, remover works, scoped ribbon change', () => {
  const { ws } = makeWs()
  const changes = []
  ws.on('layout-change', (c) => changes.push(c.parts))
  const remove = ws.addRibbonAction({
    id: 'a1',
    title: 'T',
    icon: null,
    position: 'bottom',
    onClick: () => {},
  })
  assert.deepEqual(changes.at(-1), ['ribbon'])
  assert.equal(ws.getRibbonActions().length, 1)
  assert.equal(ws.getRibbonActions()[0].position, 'bottom')
  assert.throws(() =>
    ws.addRibbonAction({
      id: 'a1',
      title: 'T2',
      icon: null,
      onClick: () => {},
    }),
  )
  remove()
  assert.equal(ws.getRibbonActions().length, 0)
  assert.deepEqual(changes.at(-1), ['ribbon'])
  remove() // 再次调用无副作用
})

test('onLayoutReady queues callbacks, supports unsubscribe, and runs late callbacks immediately', () => {
  const { ws } = makeWs()
  const calls = []
  ws.onLayoutReady(() => calls.push('first'))
  const off = ws.onLayoutReady(() => calls.push('removed'))
  off()
  assert.equal(ws.layoutReady, false)

  ws.markLayoutReady()
  ws.markLayoutReady()
  assert.equal(ws.layoutReady, true)
  assert.deepEqual(calls, ['first'])

  ws.onLayoutReady(() => calls.push('late'))
  assert.deepEqual(calls, ['first', 'late'])
})
