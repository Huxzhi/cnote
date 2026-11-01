/**
 * cnote workspace: panes, tabs, file documents and view registry.
 *
 * The store is plain data + async API calls. React renders from its snapshot;
 * other client plugins receive the same object through `ctx.cnoteWorkspace`.
 */
// @ts-nocheck
import { api } from './api.ts'

let sequence = 0
const uid = (prefix) => `${prefix}-${Date.now().toString(36)}-${(sequence++).toString(36)}`

function basename(path) {
  const normalized = String(path).replaceAll('\\', '/')
  return normalized.slice(normalized.lastIndexOf('/') + 1)
}

function cloneSizes(sizes) {
  return Array.isArray(sizes) ? sizes.slice() : [50, 50]
}

function normalizeSizes(sizes) {
  const total = sizes.reduce((sum, value) => sum + value, 0)
  if (!Number.isFinite(total) || total <= 0) return sizes.map(() => 100 / sizes.length)
  return sizes.map((value) => (value / total) * 100)
}

function makePane(tabs = [], activeTabId = null) {
  return { type: 'pane', id: uid('pane'), tabs, activeTabId }
}

function makeEmptyTab(path, viewId, viewPinned = false) {
  return {
    id: uid('tab'),
    path,
    viewId,
    viewPinned,
    title: basename(path),
    content: '',
    savedContent: '',
    version: '',
    file: null,
    dirty: false,
    saving: false,
    loading: true,
    error: null,
  }
}

function initialState() {
  const pane = makePane()
  return {
    revision: 0,
    layout: pane,
    activePaneId: pane.id,
    regions: {
      left: { visible: true, width: 270 },
      right: { visible: true, width: 320 },
    },
    views: [],
    error: null,
  }
}

function eachPane(node, visit) {
  if (!node) return
  if (node.type === 'pane') {
    visit(node)
    return
  }
  for (const child of node.children) eachPane(child, visit)
}

function findPane(node, id) {
  if (!node) return null
  if (node.type === 'pane') return node.id === id ? node : null
  for (const child of node.children) {
    const found = findPane(child, id)
    if (found) return found
  }
  return null
}

function replacePane(node, id, replacement) {
  if (!node) return replacement
  if (node.type === 'pane') return node.id === id ? replacement : node
  node.children = node.children.map((child) => replacePane(child, id, replacement))
  return node
}

function pruneLayout(node, isRoot = false) {
  if (!node) return null
  if (node.type === 'pane') {
    if (node.tabs.length === 0 && !isRoot) return null
    return node
  }
  const children = node.children
    .map((child) => pruneLayout(child, false))
    .filter(Boolean)
  if (children.length === 0) return null
  if (children.length === 1) return children[0]
  node.children = children
  node.sizes = normalizeSizes(cloneSizes(node.sizes).slice(0, children.length))
  return node
}

function firstPane(node) {
  if (!node) return null
  if (node.type === 'pane') return node
  for (const child of node.children) {
    const pane = firstPane(child)
    if (pane) return pane
  }
  return null
}

function paneIndex(node, paneId) {
  let index = -1
  let found = -1
  eachPane(node, (pane) => {
    index += 1
    if (pane.id === paneId) found = index
  })
  return found
}

function paneAt(node, target) {
  let index = -1
  let found = null
  eachPane(node, (pane) => {
    index += 1
    if (index === target) found = pane
  })
  return found
}

function tabTitle(file) {
  return file && file.metadata && typeof file.metadata.title === 'string' && file.metadata.title.trim() !== ''
    ? file.metadata.title
    : basename(file.path)
}

export class CnoteWorkspaceStore {
  constructor() {
    this.state = initialState()
    this.listeners = new Set()
    this.views = new Map()
    this.loadingPaths = new Set()
    this.storageKey = null
    this.saveTimer = null
    this.onAfterSave = null
  }

  getSnapshot = () => this.state

  subscribe = (listener) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  emit() {
    for (const listener of [...this.listeners]) listener()
  }

  touch(patch = {}) {
    this.state = {
      ...this.state,
      ...patch,
      revision: this.state.revision + 1,
    }
    this.emit()
    this.schedulePersist()
  }

  dispose() {
    if (this.saveTimer !== null) clearTimeout(this.saveTimer)
    this.saveTimer = null
    this.listeners.clear()
    this.views.clear()
  }

  setAfterSave(callback) {
    this.onAfterSave = callback
  }

  setVaultKey(key) {
    const normalized = typeof key === 'string' && key !== '' ? key : 'default'
    const next = `cnote.workspace.v1:${normalized}`
    if (next === this.storageKey) return
    this.storageKey = next
  }

  // ── regions ───────────────────────────────────────────────────────────────

  setRegionVisible(region, visible) {
    const current = this.state.regions[region]
    if (!current || current.visible === visible) return
    this.state.regions = {
      ...this.state.regions,
      [region]: { ...current, visible },
    }
    this.touch()
  }

  toggleRegion(region) {
    const current = this.state.regions[region]
    if (current) this.setRegionVisible(region, !current.visible)
  }

  setRegionWidth(region, width) {
    const current = this.state.regions[region]
    if (!current) return
    const next = Math.max(190, Math.min(620, Math.round(width)))
    if (current.width === next) return
    this.state.regions = {
      ...this.state.regions,
      [region]: { ...current, width: next },
    }
    this.touch()
  }

  // ── view registry ────────────────────────────────────────────────────────

  registerView(view) {
    if (!view || typeof view.id !== 'string' || view.id === '') {
      throw new Error('[cnote] registerView requires a non-empty id')
    }
    if (typeof view.component !== 'function') {
      throw new Error(`[cnote] view "${view.id}" requires a React component`)
    }
    if (this.views.has(view.id)) {
      throw new Error(`[cnote] view "${view.id}" is already registered`)
    }
    this.views.set(view.id, {
      id: view.id,
      title: typeof view.title === 'string' ? view.title : view.id,
      match: typeof view.match === 'function' ? view.match : () => 0,
      component: view.component,
    })
    this.syncViews()
    return () => {
      if (this.views.delete(view.id)) this.syncViews()
    }
  }

  syncViews() {
    this.state.views = [...this.views.values()]
    eachPane(this.state.layout, (pane) => {
      for (const tab of pane.tabs) {
        const valid = this.views.has(tab.viewId)
        if (tab.viewPinned && valid) continue
        const fallback = this.resolveView(tab.file)
        if (fallback) {
          tab.viewId = fallback.id
          if (!valid) tab.viewPinned = false
        }
      }
    })
    this.touch()
  }

  listViews(file) {
    const views = [...this.views.values()]
    if (!file) return views
    return views
      .map((view) => {
        let score = 0
        try {
          score = view.match(file)
        } catch {
          score = 0
        }
        return { view, score: typeof score === 'number' ? score : score === true ? 50 : 0 }
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.view)
  }

  resolveView(file, preferredId) {
    if (preferredId && this.views.has(preferredId)) {
      const preferred = this.views.get(preferredId)
      if (!file) return preferred
      try {
        if (preferred.match(file) > 0) return preferred
      } catch {
        // fall through to the best match
      }
    }
    return this.listViews(file)[0] ?? this.views.get('cnote.text') ?? [...this.views.values()][0] ?? null
  }

  // ── tabs / panes ─────────────────────────────────────────────────────────

  pane(id) {
    return findPane(this.state.layout, id)
  }

  activePane() {
    return findPane(this.state.layout, this.state.activePaneId) ?? firstPane(this.state.layout)
  }

  activeTab() {
    const pane = this.activePane()
    if (!pane) return null
    return pane.tabs.find((tab) => tab.id === pane.activeTabId) ?? pane.tabs[0] ?? null
  }

  activeFile() {
    const tab = this.activeTab()
    return tab ? tab.file : null
  }

  hasTabs() {
    let found = false
    eachPane(this.state.layout, (pane) => {
      if (pane.tabs.length > 0) found = true
    })
    return found
  }

  findTab(tabId) {
    let result = null
    eachPane(this.state.layout, (pane) => {
      const tab = pane.tabs.find((item) => item.id === tabId)
      if (tab) result = { pane, tab }
    })
    return result
  }

  findTabByPath(path) {
    let result = null
    eachPane(this.state.layout, (pane) => {
      const tab = pane.tabs.find((item) => item.path === path)
      if (tab) result = { pane, tab }
    })
    return result
  }

  focusPane(paneId) {
    if (this.pane(paneId)) this.state.activePaneId = paneId
  }

  activateTab(paneId, tabId) {
    const pane = this.pane(paneId)
    if (!pane) return
    const tab = pane.tabs.find((item) => item.id === tabId)
    if (!tab) return
    pane.activeTabId = tab.id
    this.state.activePaneId = pane.id
    this.touch()
  }

  activatePane(paneId) {
    if (!this.pane(paneId)) return
    this.state.activePaneId = paneId
    this.touch()
  }

  async openFile(path, options = {}) {
    if (typeof path !== 'string' || path === '') return null
    const existing = this.findTabByPath(path)
    if (existing) {
      this.activateTab(existing.pane.id, existing.tab.id)
      return existing.tab.id
    }
    if (this.loadingPaths.has(path)) return null
    this.loadingPaths.add(path)
    try {
      let file
      try {
        file = await api('file', { path })
      } catch (readError) {
        // Images, PDFs and other binary assets cannot be decoded as text.
        // Fall back to the indexed snapshot so their view plugin can render
        // the file through the raw asset route.
        const meta = await api('meta', { path }).catch(() => null)
        if (!meta) throw readError
        file = {
          ...meta,
          path: meta.path ?? path,
          version: '',
          content: '',
          contentHash: meta.contentHash ?? null,
          backlinks: [],
        }
      }
      if (!file) throw new Error('empty file response')
      const pane = options.paneId ? this.pane(options.paneId) : this.activePane()
      const target = pane ?? this.activePane()
      if (!target) return null
      const view = this.resolveView(file, options.viewId)
      if (!view) throw new Error('no cnote view is registered')
      const tab = {
        id: uid('tab'),
        path: file.path,
        viewId: view.id,
        viewPinned: false,
        title: tabTitle(file),
        content: file.content,
        savedContent: file.content,
        version: file.version,
        file,
        dirty: false,
        saving: false,
        loading: false,
        error: null,
      }
      target.tabs.push(tab)
      target.activeTabId = tab.id
      this.state.activePaneId = target.id
      this.state.error = null
      this.touch()
      return tab.id
    } catch (cause) {
      this.state.error = cause instanceof Error ? cause.message : String(cause)
      this.touch()
      return null
    } finally {
      this.loadingPaths.delete(path)
    }
  }

  openView(viewId, options = {}) {
    const view = this.views.get(viewId)
    if (!view) {
      this.state.error = `view "${viewId}" is not registered`
      this.touch()
      return null
    }
    const pane = options.paneId ? this.pane(options.paneId) : this.activePane()
    const target = pane ?? this.activePane()
    if (!target) return null
    const tab = {
      id: uid('tab'),
      path: options.path ?? null,
      viewId: view.id,
      viewPinned: true,
      title: options.title ?? view.title,
      content: options.content ?? '',
      savedContent: options.content ?? '',
      version: '',
      file: options.file ?? null,
      dirty: false,
      saving: false,
      loading: false,
      error: null,
    }
    target.tabs.push(tab)
    target.activeTabId = tab.id
    this.state.activePaneId = target.id
    this.touch()
    return tab.id
  }

  closeTab(paneId, tabId) {
    const pane = this.pane(paneId)
    if (!pane) return
    const index = pane.tabs.findIndex((tab) => tab.id === tabId)
    if (index < 0) return
    pane.tabs.splice(index, 1)
    if (pane.activeTabId === tabId) {
      const next = pane.tabs[Math.min(index, pane.tabs.length - 1)]
      pane.activeTabId = next ? next.id : null
    }
    const isRootPane = this.state.layout === pane
    if (pane.tabs.length === 0 && !isRootPane) {
      const pruned = pruneLayout(this.state.layout, true)
      this.state.layout = pruned ?? makePane()
    }
    if (!this.pane(this.state.activePaneId)) {
      const first = firstPane(this.state.layout)
      this.state.activePaneId = first ? first.id : null
    }
    this.touch()
  }

  closeActiveTab() {
    const pane = this.activePane()
    if (pane && pane.activeTabId) this.closeTab(pane.id, pane.activeTabId)
  }

  moveTab(fromPaneId, tabId, toPaneId, index = null) {
    const source = this.pane(fromPaneId)
    const target = this.pane(toPaneId)
    if (!source || !target) return
    const fromIndex = source.tabs.findIndex((tab) => tab.id === tabId)
    if (fromIndex < 0) return
    const [tab] = source.tabs.splice(fromIndex, 1)
    if (source.activeTabId === tabId) {
      const next = source.tabs[Math.min(fromIndex, source.tabs.length - 1)]
      source.activeTabId = next ? next.id : null
    }
    const insertAt = index === null ? target.tabs.length : Math.max(0, Math.min(index, target.tabs.length))
    target.tabs.splice(insertAt, 0, tab)
    target.activeTabId = tab.id
    this.state.activePaneId = target.id
    if (source !== target && source.tabs.length === 0) {
      const pruned = pruneLayout(this.state.layout, true)
      this.state.layout = pruned ?? makePane()
      const first = firstPane(this.state.layout)
      if (first) this.state.activePaneId = first.id
    }
    this.touch()
  }

  splitTab(fromPaneId, tabId, targetPaneId, side) {
    const source = this.pane(fromPaneId)
    const target = this.pane(targetPaneId)
    if (!source || !target) return
    if (source === target && source.tabs.length <= 1) return
    const index = source.tabs.findIndex((tab) => tab.id === tabId)
    if (index < 0) return
    const [tab] = source.tabs.splice(index, 1)
    if (source.activeTabId === tabId) {
      const next = source.tabs[Math.min(index, source.tabs.length - 1)]
      source.activeTabId = next ? next.id : null
    }
    if (source !== target && source.tabs.length === 0) {
      this.state.layout = pruneLayout(this.state.layout, true) ?? makePane()
    }
    const targetNow = this.pane(target.id)
    if (!targetNow) return
    const newPane = makePane([tab], tab.id)
    const direction = side === 'left' || side === 'right' ? 'row' : 'column'
    const split = {
      type: 'split',
      id: uid('split'),
      direction,
      sizes: [50, 50],
      children: side === 'left' || side === 'top' ? [newPane, targetNow] : [targetNow, newPane],
    }
    this.state.layout = replacePane(this.state.layout, targetNow.id, split)
    this.state.activePaneId = newPane.id
    this.touch()
  }

  dropTab(fromPaneId, tabId, targetPaneId, zone = 'center') {
    if (zone === 'center') {
      this.moveTab(fromPaneId, tabId, targetPaneId)
      return
    }
    this.splitTab(fromPaneId, tabId, targetPaneId, zone)
  }

  resizeSplit(splitId, sizes) {
    const split = (function find(node) {
      if (!node) return null
      if (node.type === 'pane') return null
      if (node.id === splitId) return node
      for (const child of node.children) {
        const found = find(child)
        if (found) return found
      }
      return null
    })(this.state.layout)
    if (!split) return
    split.sizes = normalizeSizes(sizes)
    this.touch()
  }

  setTabView(tabId, viewId) {
    const found = this.findTab(tabId)
    if (!found || !this.views.has(viewId)) return
    found.tab.viewId = viewId
    found.tab.viewPinned = true
    this.touch()
  }

  setContent(tabId, content) {
    const found = this.findTab(tabId)
    if (!found) return
    found.tab.content = content
    found.tab.dirty = content !== found.tab.savedContent
    found.tab.error = null
    this.touch()
  }

  async saveTab(tabId) {
    const found = this.findTab(tabId)
    if (!found) return false
    const { tab } = found
    if (tab.path === null || tab.saving) return false
    const content = tab.content
    tab.saving = true
    tab.error = null
    this.touch()
    try {
      const result = await api('write', {
        path: tab.path,
        content,
        expectedVersion: tab.version,
      })
      const file = await api('file', { path: tab.path })
      tab.file = file
      tab.version = file.version
      tab.title = tabTitle(file)
      tab.savedContent = content
      tab.dirty = tab.content !== content
      if (result && result.warning) tab.error = result.warning
      tab.saving = false
      this.touch()
      if (typeof this.onAfterSave === 'function') void this.onAfterSave(tab.path)
      return true
    } catch (cause) {
      tab.saving = false
      tab.error = cause instanceof Error ? cause.message : String(cause)
      this.touch()
      return false
    }
  }

  async reloadTab(tabId) {
    const found = this.findTab(tabId)
    if (!found || found.tab.path === null) return
    try {
      const file = await api('file', { path: found.tab.path })
      const tab = found.tab
      tab.file = file
      tab.version = file.version
      tab.title = tabTitle(file)
      tab.content = file.content
      tab.savedContent = file.content
      tab.dirty = false
      tab.loading = false
      tab.error = null
      this.touch()
    } catch (cause) {
      found.tab.error = cause instanceof Error ? cause.message : String(cause)
      this.touch()
    }
  }

  async reloadActive() {
    const tab = this.activeTab()
    if (tab && !tab.dirty) await this.reloadTab(tab.id)
  }

  // ── persistence ─────────────────────────────────────────────────────────

  storage() {
    try {
      return typeof localStorage === 'undefined' ? null : localStorage
    } catch {
      return null
    }
  }

  schedulePersist() {
    if (!this.storageKey) return
    if (this.saveTimer !== null) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.persist()
    }, 250)
  }

  serializeNode(node) {
    if (node.type === 'pane') {
      return {
        type: 'pane',
        tabs: node.tabs
          .filter((tab) => typeof tab.path === 'string' && tab.path !== '')
          .map((tab) => ({ path: tab.path, viewId: tab.viewId, pinned: tab.viewPinned === true })),
        activeIndex: Math.max(0, node.tabs.findIndex((tab) => tab.id === node.activeTabId)),
      }
    }
    return {
      type: 'split',
      direction: node.direction,
      sizes: cloneSizes(node.sizes),
      children: node.children.map((child) => this.serializeNode(child)),
    }
  }

  persist() {
    const storage = this.storage()
    if (!storage || !this.storageKey) return
    const payload = {
      version: 1,
      regions: this.state.regions,
      activePaneIndex: Math.max(0, paneIndex(this.state.layout, this.state.activePaneId)),
      layout: this.serializeNode(this.state.layout),
    }
    try {
      storage.setItem(this.storageKey, JSON.stringify(payload))
    } catch {
      // Quota or privacy mode: workspace layout is optional.
    }
  }

  hydrateNode(node) {
    if (!node || typeof node !== 'object') return null
    if (node.type === 'pane') {
      const tabs = Array.isArray(node.tabs)
        ? node.tabs
            .filter((entry) => entry && typeof entry.path === 'string' && entry.path !== '')
            .map((entry) => makeEmptyTab(
              entry.path,
              typeof entry.viewId === 'string' ? entry.viewId : 'cnote.text',
              entry.pinned === true,
            ))
        : []
      const activeIndex = Number.isInteger(node.activeIndex) ? Math.max(0, Math.min(node.activeIndex, tabs.length - 1)) : 0
      return makePane(tabs, tabs[activeIndex] ? tabs[activeIndex].id : null)
    }
    if (node.type === 'split' && Array.isArray(node.children)) {
      const children = node.children.map((child) => this.hydrateNode(child)).filter(Boolean)
      if (children.length === 0) return null
      if (children.length === 1) return children[0]
      return {
        type: 'split',
        id: uid('split'),
        direction: node.direction === 'column' ? 'column' : 'row',
        sizes: normalizeSizes(cloneSizes(node.sizes).slice(0, children.length)),
        children,
      }
    }
    return null
  }

  async loadPlaceholder(tab) {
    try {
      const file = await api('file', { path: tab.path })
      tab.file = file
      tab.version = file.version
      tab.title = tabTitle(file)
      tab.content = file.content
      tab.savedContent = file.content
      tab.dirty = false
      tab.loading = false
      tab.error = null
      if (!tab.viewPinned && (!tab.viewId || !this.views.has(tab.viewId))) {
        const view = this.resolveView(file)
        if (view) tab.viewId = view.id
      }
      this.touch()
    } catch (cause) {
      tab.loading = false
      tab.error = cause instanceof Error ? cause.message : String(cause)
      this.touch()
    }
  }

  async restore() {
    const storage = this.storage()
    if (!storage || !this.storageKey) return false
    let payload = null
    try {
      payload = JSON.parse(storage.getItem(this.storageKey) || 'null')
    } catch {
      payload = null
    }
    if (!payload || payload.version !== 1 || !payload.layout) return false
    const layout = this.hydrateNode(payload.layout)
    if (!layout) return false
    const first = firstPane(layout)
    const savedPane = Number.isInteger(payload.activePaneIndex) ? paneAt(layout, payload.activePaneIndex) : null
    this.state = {
      ...this.state,
      layout,
      activePaneId: savedPane?.id ?? first?.id ?? null,
      regions: {
        left: { visible: payload.regions?.left?.visible !== false, width: Number(payload.regions?.left?.width) || 270 },
        right: { visible: payload.regions?.right?.visible !== false, width: Number(payload.regions?.right?.width) || 320 },
      },
    }
    this.emit()
    const pending = []
    eachPane(layout, (pane) => {
      for (const tab of pane.tabs) {
        if (tab.path) pending.push(this.loadPlaceholder(tab))
      }
    })
    await Promise.all(pending)
    return this.hasTabs()
  }
}

export function createWorkspaceStore() {
  return new CnoteWorkspaceStore()
}
