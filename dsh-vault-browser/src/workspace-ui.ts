/**
 * Workspace renderer: tab bars, draggable tabs, split panes and the built-in
 * CM6 file view. The store owns all state; this module only renders snapshots.
 */
// @ts-nocheck
import * as React from 'react'
import { CM6Editor } from './preview.ts'

const h = React.createElement
const STYLE_ID = 'cnote-workspace-style'
let draggingTab = null

const css = `
.cnote-workspace { display:flex; flex:1 1 auto; min-width:0; min-height:0; background:var(--dsw-alias-bg-base, transparent); color:var(--dsw-alias-label-primary, inherit); }
.cnote-split { display:flex; flex:1 1 auto; min-width:0; min-height:0; }
.cnote-split-row { flex-direction:row; }
.cnote-split-col { flex-direction:column; }
.cnote-split-child { display:flex; min-width:0; min-height:0; }
.cnote-divider { flex:0 0 6px; position:relative; touch-action:none; z-index:2; }
.cnote-divider:after { content:''; position:absolute; background:var(--dsw-alias-border-l1, rgba(127,127,127,.25)); transition:background .15s; }
.cnote-divider-row { cursor:col-resize; margin:0 -3px; }
.cnote-divider-row:after { width:1px; top:0; bottom:0; left:50%; }
.cnote-divider-col { cursor:row-resize; margin:-3px 0; }
.cnote-divider-col:after { height:1px; left:0; right:0; top:50%; }
.cnote-divider:hover:after { background:var(--dsw-alias-brand-primary, #4ea1ff); }
.cnote-pane { display:flex; flex-direction:column; flex:1 1 auto; min-width:0; min-height:0; position:relative; }
.cnote-tabbar { display:flex; flex:0 0 auto; align-items:stretch; height:36px; border-bottom:1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.25)); background:var(--dsw-alias-bg-layer-1, rgba(127,127,127,.03)); overflow:hidden; }
.cnote-tablist { display:flex; flex:1 1 auto; min-width:0; overflow-x:auto; scrollbar-width:none; }
.cnote-tablist::-webkit-scrollbar { display:none; }
.cnote-tab { display:flex; align-items:center; gap:6px; flex:0 0 auto; max-width:180px; min-width:70px; padding:0 6px 0 12px; border:0; border-right:1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.2)); background:transparent; color:var(--dsw-alias-label-secondary, inherit); font:inherit; font-size:12px; cursor:pointer; user-select:none; }
.cnote-tab:hover { background:var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.08)); }
.cnote-tab-active { color:var(--dsw-alias-label-primary, inherit); background:var(--dsw-alias-bg-base, transparent); box-shadow:inset 0 -2px 0 var(--dsw-alias-brand-primary, #4ea1ff); }
.cnote-tab-title { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1 1 auto; min-width:0; }
.cnote-tab-dot { width:6px; height:6px; flex:0 0 auto; border-radius:50%; background:var(--dsw-alias-state-warn-primary, #d99a00); }
.cnote-tab-close { width:18px; height:18px; flex:0 0 auto; display:inline-flex; align-items:center; justify-content:center; border:0; border-radius:4px; background:transparent; color:inherit; cursor:pointer; font-size:14px; line-height:1; padding:0; }
.cnote-tab-close:hover { background:var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.12)); }
.cnote-tab-drop { box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary, #4ea1ff); }
.cnote-tab-actions { display:flex; align-items:center; gap:4px; flex:0 0 auto; padding:0 6px; border-left:1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.18)); }
.cnote-tab-select { max-width:120px; height:24px; border:1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.3)); border-radius:6px; background:var(--dsw-alias-bg-layer-1, transparent); color:inherit; font:inherit; font-size:11px; }
.cnote-tab-save { height:24px; padding:0 9px; border:1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.3)); border-radius:6px; background:transparent; color:inherit; font:inherit; font-size:11px; cursor:pointer; }
.cnote-tab-save:hover { background:var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.12)); }
.cnote-tab-save:disabled { opacity:.5; cursor:default; }
.cnote-pane-body { flex:1 1 auto; min-height:0; display:flex; position:relative; }
.cnote-tab-panel { display:flex; flex-direction:column; flex:1 1 auto; min-width:0; min-height:0; overflow:auto; }
.cnote-tab-panel[hidden] { display:none !important; }
.cnote-tab-panel .cnote-cm-editor-host { height:100%; overflow:auto; }
.cnote-empty { flex:1 1 auto; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:8px; color:var(--dsw-alias-label-secondary, inherit); font-size:12px; padding:24px; text-align:center; }
.cnote-drop { position:absolute; pointer-events:none; z-index:6; background:color-mix(in srgb, var(--dsw-alias-brand-primary, #4ea1ff) 18%, transparent); border:1px solid var(--dsw-alias-brand-primary, #4ea1ff); border-radius:4px; }
.cnote-view-error { padding:16px; color:var(--dsw-alias-state-error-primary, #e5534b); font-size:12px; white-space:pre-wrap; }
`

function ensureCss() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = css
  document.head.append(style)
}

function fileName(path) {
  const normalized = String(path || '').replaceAll('\\', '/')
  return normalized.slice(normalized.lastIndexOf('/') + 1)
}

function MarkdownFileView({ file, content, active, actions }) {
  if (!file) {
    return h('div', { className: 'cnote-empty' }, 'This view has no file document.')
  }
  return h(CM6Editor, {
    content,
    file,
    editable: true,
    visible: active !== false,
    onChange: (value) => actions.setContent(value),
    onSave: (value) => {
      if (typeof value === 'string') actions.setContent(value)
      void actions.save()
    },
    onOpen: (path) => void actions.openFile(path),
  })
}

function MarkdownPreviewView({ file, content, active, actions }) {
  if (!file) {
    return h('div', { className: 'cnote-empty' }, 'This view has no file document.')
  }
  return h(CM6Editor, {
    content,
    file,
    editable: false,
    visible: active !== false,
    onOpen: (path) => void actions.openFile(path),
  })
}

export function registerBuiltinViews(store) {
  store.registerView({
    id: 'cnote.markdown',
    title: 'CM6',
    match(file) {
      if (!file || file.metadata?.attachment) return false
      return /\.(?:md|markdown|mdx)$/i.test(file.path) ? 100 : false
    },
    component: MarkdownFileView,
  })
  store.registerView({
    id: 'cnote.preview',
    title: 'Preview',
    match(file) {
      if (!file || file.metadata?.attachment) return false
      return /\.(?:md|markdown|mdx)$/i.test(file.path) ? 90 : false
    },
    component: MarkdownPreviewView,
  })
  store.registerView({
    id: 'cnote.text',
    title: 'Plain text',
    match() {
      return 1
    },
    component: MarkdownFileView,
  })
}

class ViewBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  render() {
    if (this.state.error) {
      return h('pre', { className: 'cnote-view-error' }, `View crashed: ${String(this.state.error?.message ?? this.state.error)}`)
    }
    return this.props.children
  }
}

function TabContent({ store, pane, tab, active, t }) {
  const view = store.resolveView(tab.file, tab.viewId) ?? store.listViews(tab.file)[0]
  const actions = React.useMemo(
    () => ({
      setContent: (value) => store.setContent(tab.id, value),
      save: () => store.saveTab(tab.id),
      close: () => store.closeTab(pane.id, tab.id),
      openFile: (path, options) => store.openFile(path, options),
      setView: (viewId) => store.setTabView(tab.id, viewId),
    }),
    [store, pane.id, tab.id],
  )
  let body
  if (tab.loading) {
    body = h('div', { className: 'cnote-empty' }, t('loading'))
  } else if (tab.error && !tab.file) {
    body = h('div', { className: 'cnote-empty' }, tab.error)
  } else if (!view) {
    body = h('div', { className: 'cnote-empty' }, 'No view is registered for this file.')
  } else {
    body = h(
      'div',
      { style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 } },
      tab.error
        ? h('div', { className: 'cnote-view-error', style: { flex: '0 0 auto' } }, tab.error)
        : null,
      h(ViewBoundary, { key: view.id }, h(view.component, {
        tabId: tab.id,
        paneId: pane.id,
        active,
        file: tab.file,
        content: tab.content,
        dirty: tab.dirty,
        saving: tab.saving,
        error: tab.error,
        t,
        actions,
      })),
    )
  }
  return h('div', {
    className: 'cnote-tab-panel',
    hidden: !active,
    'data-tab-id': tab.id,
  }, body)
}

function PaneView({ store, pane, t }) {
  const [dropZone, setDropZone] = React.useState(null)
  const [tabDrop, setTabDrop] = React.useState(null)
  const bodyRef = React.useRef(null)
  const activeTab = pane.tabs.find((tab) => tab.id === pane.activeTabId) ?? pane.tabs[0] ?? null
  const views = activeTab ? store.listViews(activeTab.file) : []
  const activeViewId = activeTab?.viewId
  if (activeTab && activeViewId && !views.some((view) => view.id === activeViewId)) {
    const current = store.state.views.find((view) => view.id === activeViewId)
    if (current) views.unshift(current)
  }

  const readDrag = (event) => {
    if (draggingTab) return draggingTab
    try {
      const raw = event.dataTransfer.getData('application/x-cnote-tab') || event.dataTransfer.getData('text/plain')
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed.tabId === 'string' && typeof parsed.paneId === 'string') return parsed
    } catch {
      // Not a cnote tab.
    }
    return null
  }

  const zoneAt = (event) => {
    const element = bodyRef.current
    if (!element) return 'center'
    const rect = element.getBoundingClientRect()
    const x = (event.clientX - rect.left) / Math.max(1, rect.width)
    const y = (event.clientY - rect.top) / Math.max(1, rect.height)
    if (x < 0.25) return 'left'
    if (x > 0.75) return 'right'
    if (y < 0.25) return 'top'
    if (y > 0.75) return 'bottom'
    return 'center'
  }

  const startDrag = (event, tab) => {
    event.dataTransfer.effectAllowed = 'move'
    const payload = JSON.stringify({ paneId: pane.id, tabId: tab.id })
    draggingTab = { paneId: pane.id, tabId: tab.id }
    event.dataTransfer.setData('application/x-cnote-tab', payload)
    event.dataTransfer.setData('text/plain', payload)
    store.activateTab(pane.id, tab.id)
  }

  const dropOnPane = (event) => {
    event.preventDefault()
    event.stopPropagation()
    const drag = readDrag(event)
    const zone = zoneAt(event)
    draggingTab = null
    setDropZone(null)
    if (!drag) return
    store.dropTab(drag.paneId, drag.tabId, pane.id, zone)
  }

  const dropStyle = (() => {
    if (!dropZone) return null
    if (dropZone === 'left') return { left: 0, top: 0, bottom: 0, width: '50%' }
    if (dropZone === 'right') return { right: 0, top: 0, bottom: 0, width: '50%' }
    if (dropZone === 'top') return { left: 0, right: 0, top: 0, height: '50%' }
    if (dropZone === 'bottom') return { left: 0, right: 0, bottom: 0, height: '50%' }
    return { left: '12%', right: '12%', top: '12%', bottom: '12%' }
  })()

  return h(
    'section',
    {
      className: 'cnote-pane',
      onPointerDown: () => store.activatePane(pane.id),
    },
    h(
      'div',
      { className: 'cnote-tabbar' },
      h(
        'div',
        {
          className: 'cnote-tablist',
          onDragOver: (event) => {
            if (!readDrag(event)) return
            event.preventDefault()
          },
        },
        pane.tabs.map((tab, index) =>
          h(
            'div',
            {
              key: tab.id,
              draggable: true,
              className: `cnote-tab${tab.id === pane.activeTabId ? ' cnote-tab-active' : ''}${tabDrop?.tabId === tab.id ? ' cnote-tab-drop' : ''}`,
              title: tab.path || tab.title,
              onDragStart: (event) => startDrag(event, tab),
              onDragEnd: () => {
                draggingTab = null
                setTabDrop(null)
                setDropZone(null)
              },
              onDragOver: (event) => {
                if (!readDrag(event)) return
                event.preventDefault()
                event.stopPropagation()
                const rect = event.currentTarget.getBoundingClientRect()
                const before = event.clientX < rect.left + rect.width / 2
                setTabDrop({ tabId: tab.id, index: before ? index : index + 1 })
              },
              onDrop: (event) => {
                event.preventDefault()
                event.stopPropagation()
                const drag = readDrag(event)
                const rect = event.currentTarget.getBoundingClientRect()
                const before = event.clientX < rect.left + rect.width / 2
                draggingTab = null
                setTabDrop(null)
                if (!drag) return
                store.moveTab(drag.paneId, drag.tabId, pane.id, before ? index : index + 1)
              },
              onClick: () => store.activateTab(pane.id, tab.id),
            },
            h('span', { className: 'cnote-tab-title' }, tab.title || fileName(tab.path)),
            tab.dirty ? h('span', { className: 'cnote-tab-dot', title: 'Unsaved' }) : null,
            h(
              'button',
              {
                type: 'button',
                className: 'cnote-tab-close',
                title: 'Close',
                onClick: (event) => {
                  event.stopPropagation()
                  store.closeTab(pane.id, tab.id)
                },
              },
              '×',
            ),
          ),
        ),
      ),
      activeTab
        ? h(
            'div',
            { className: 'cnote-tab-actions' },
            views.length > 1
              ? h(
                  'select',
                  {
                    className: 'cnote-tab-select',
                    title: 'View',
                    value: activeViewId,
                    onChange: (event) => store.setTabView(activeTab.id, event.target.value),
                  },
                  views.map((view) => h('option', { key: view.id, value: view.id }, view.title)),
                )
              : null,
            activeTab.dirty
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'cnote-tab-save',
                    disabled: activeTab.saving,
                    onClick: () => void store.saveTab(activeTab.id),
                  },
                  activeTab.saving ? t('saving') : t('save'),
                )
              : null,
          )
        : null,
    ),
    h(
      'div',
      {
        ref: bodyRef,
        className: 'cnote-pane-body',
        onDragOver: (event) => {
          if (!readDrag(event)) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
          setDropZone(zoneAt(event))
        },
        onDragLeave: (event) => {
          if (event.currentTarget.contains(event.relatedTarget)) return
          setDropZone(null)
        },
        onDrop: dropOnPane,
      },
      pane.tabs.length === 0
        ? h('div', { className: 'cnote-empty' }, t('emptyFile'))
        : pane.tabs.map((tab) =>
            h(TabContent, {
              key: tab.id,
              store,
              pane,
              tab,
              active: tab.id === activeTab?.id,
              t,
            }),
          ),
      dropStyle ? h('div', { className: 'cnote-drop', style: dropStyle }) : null,
    ),
  )
}

function SplitView({ store, node, t }) {
  const ref = React.useRef(null)
  const direction = node.direction
  const startResize = (index, event) => {
    event.preventDefault()
    event.stopPropagation()
    const start = direction === 'row' ? event.clientX : event.clientY
    const sizes = node.sizes.slice()
    const rect = ref.current?.getBoundingClientRect()
    const total = direction === 'row' ? rect?.width ?? 1 : rect?.height ?? 1
    const move = (moveEvent) => {
      const current = direction === 'row' ? moveEvent.clientX : moveEvent.clientY
      const deltaPct = ((current - start) / Math.max(1, total)) * 100
      const next = sizes.slice()
      next[index] = Math.max(10, sizes[index] + deltaPct)
      next[index + 1] = Math.max(10, sizes[index + 1] - deltaPct)
      store.resizeSplit(node.id, next)
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
  }
  return h(
    'div',
    {
      ref,
      className: `cnote-split cnote-split-${direction === 'row' ? 'row' : 'col'}`,
    },
    node.children.flatMap((child, index) => {
      const parts = [
        h(
          'div',
          {
            key: child.id,
            className: 'cnote-split-child',
            style: { flex: `${node.sizes[index] ?? 100 / node.children.length} 1 0%` },
          },
          h(NodeView, { store, node: child, t }),
        ),
      ]
      if (index < node.children.length - 1) {
        parts.push(
          h('div', {
            key: `divider-${node.id}-${index}`,
            className: `cnote-divider cnote-divider-${direction === 'row' ? 'row' : 'col'}`,
            onPointerDown: (event) => startResize(index, event),
          }),
        )
      }
      return parts
    }),
  )
}

function NodeView({ store, node, t }) {
  if (node.type === 'split') return h(SplitView, { store, node, t })
  return h(PaneView, { store, pane: node, t })
}

export function WorkspacePanes({ store, t }) {
  const snapshot = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  React.useEffect(() => {
    ensureCss()
  }, [])
  return h('div', { className: 'cnote-workspace' }, h(NodeView, { store, node: snapshot.layout, t }))
}
