import type { DragManager } from '../drag/DragManager.ts'
import type { DragPayload, DropIntent } from '../drag/types.ts'
import {
  clamp,
  SIDEBAR_COLLAPSE_THRESHOLD,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  type Edge,
  type RegionKind,
  type SidebarKind,
  type SplitNode,
  type TabsNode,
} from './model.ts'
import type { Workspace } from './workspace.ts'

const draggableTabs = new WeakSet<HTMLElement>()

export function makeTabDraggable(
  manager: DragManager,
  tabEl: HTMLElement,
  leafId: string,
): void {
  if (draggableTabs.has(tabEl)) return
  draggableTabs.add(tabEl)
  tabEl.draggable = true
  tabEl.addEventListener('dragstart', (event) => {
    if (!event.dataTransfer) return
    manager.setPayload(
      event.dataTransfer,
      { kind: 'leaf', leafId },
      tabEl,
    )
    event.dataTransfer.effectAllowed = 'move'
  })
  tabEl.addEventListener('dragend', () => manager.clearSession())
}

export function attachStripDropTarget(
  manager: DragManager,
  workspace: Workspace,
  strip: HTMLElement,
  node: TabsNode,
): void {
  const insertionLine = strip.ownerDocument.createElement('div')
  insertionLine.className = 'pane-tabs__insertion-line'
  strip.appendChild(insertionLine)
  manager.register(strip, {
    accepts: isWorkspaceOrFilePayload,
    resolve(event): DropIntent {
      return {
        kind: 'insert-tab',
        tabsId: node.id,
        index: tabInsertIndex(strip, event.clientX),
      }
    },
    preview(intent) {
      if (intent?.kind !== 'insert-tab') {
        insertionLine.style.display = 'none'
        return
      }
      const tabs = tabElements(strip)
      const stripRect = strip.getBoundingClientRect()
      let x: number
      if (tabs.length === 0) x = 0
      else if (intent.index >= tabs.length)
        x = tabs[tabs.length - 1].getBoundingClientRect().right - stripRect.left
      else x = tabs[intent.index].getBoundingClientRect().left - stripRect.left
      insertionLine.style.display = 'block'
      insertionLine.style.left = `${x}px`
    },
    drop(intent, payload) {
      if (intent.kind !== 'insert-tab') return
      if (payload.kind === 'leaf')
        workspace.moveLeaf(payload.leafId, node.id, intent.index)
      else if (payload.kind === 'view-type')
        workspace.createLeaf(
          {
            type: payload.viewType,
            title: payload.title,
            state: payload.state,
          },
          { tabsId: node.id, index: intent.index },
        )
      else if (payload.kind === 'vault-entry' && payload.entry.kind === 'file')
        void workspace.openFile(payload.entry.path, {
          tabsId: node.id,
          index: intent.index,
        })
    },
    dropEffect: dropEffectForWorkspace,
  })
}

export function attachContentDropTarget(
  manager: DragManager,
  workspace: Workspace,
  content: HTMLElement,
  node: TabsNode,
): void {
  const overlay = content.ownerDocument.createElement('div')
  overlay.className = 'pane-tabs__drop-overlay'
  content.appendChild(overlay)
  manager.register(content, {
    accepts: isWorkspaceOrFilePayload,
    resolve(event): DropIntent {
      const edge = contentDropEdge(content, event.clientX, event.clientY)
      return edge
        ? { kind: 'split-pane', tabsId: node.id, edge }
        : {
            kind: 'insert-tab',
            tabsId: node.id,
            index: node.children.length,
          }
    },
    preview(intent) {
      if (!intent) {
        overlay.style.display = 'none'
        return
      }
      overlay.style.display = 'block'
      const edge = intent.kind === 'split-pane' ? intent.edge : null
      switch (edge) {
        case 'top':
          overlay.style.inset = '0 0 75% 0'
          break
        case 'bottom':
          overlay.style.inset = '75% 0 0 0'
          break
        case 'left':
          overlay.style.inset = '0 75% 0 0'
          break
        case 'right':
          overlay.style.inset = '0 0 0 75%'
          break
        default:
          overlay.style.inset = '0'
      }
    },
    drop(intent, payload) {
      if (payload.kind === 'leaf') {
        if (intent.kind === 'split-pane')
          workspace.splitLeaf(payload.leafId, node.id, intent.edge)
        else if (intent.kind === 'insert-tab')
          workspace.moveLeaf(payload.leafId, node.id, intent.index)
      } else if (payload.kind === 'view-type') {
        const view = {
          type: payload.viewType,
          title: payload.title,
          state: payload.state,
        }
        if (intent.kind === 'split-pane')
          workspace.createLeaf(view, { tabsId: node.id, split: intent.edge })
        else if (intent.kind === 'insert-tab')
          workspace.createLeaf(view, { tabsId: node.id, index: intent.index })
      } else if (
        payload.kind === 'vault-entry' &&
        payload.entry.kind === 'file'
      ) {
        if (intent.kind === 'split-pane')
          void workspace.openFile(payload.entry.path, {
            tabsId: node.id,
            split: intent.edge,
          })
        else if (intent.kind === 'insert-tab')
          void workspace.openFile(payload.entry.path, {
            tabsId: node.id,
            index: intent.index,
          })
      }
    },
    dropEffect: dropEffectForWorkspace,
  })
}

function isWorkspaceOrFilePayload(payload: DragPayload): boolean {
  return payload.kind === 'leaf' || payload.kind === 'view-type' ||
    (payload.kind === 'vault-entry' && payload.entry.kind === 'file')
}

function dropEffectForWorkspace(
  payload: DragPayload,
): DataTransfer['dropEffect'] {
  return payload.kind === 'vault-entry' ? 'copy' : 'move'
}

function tabElements(strip: HTMLElement): HTMLElement[] {
  return Array.from(strip.querySelectorAll<HTMLElement>('.pane-tabs__tab'))
}

function tabInsertIndex(strip: HTMLElement, clientX: number): number {
  const tabs = tabElements(strip)
  for (let index = 0; index < tabs.length; index++) {
    const rect = tabs[index].getBoundingClientRect()
    if (clientX < rect.left + rect.width / 2) return index
  }
  return tabs.length
}

function contentDropEdge(
  content: HTMLElement,
  clientX: number,
  clientY: number,
): Edge | null {
  const rect = content.getBoundingClientRect()
  const relativeX = (clientX - rect.left) / rect.width
  const relativeY = (clientY - rect.top) / rect.height
  return relativeY < 0.25
    ? 'top'
    : relativeY > 0.75
      ? 'bottom'
      : relativeX < 0.25
        ? 'left'
        : relativeX > 0.75
          ? 'right'
          : null
}

const MIN_PANE_FRACTION = 0.1

export function startSidebarResize(
  workspace: Workspace,
  kind: SidebarKind,
  regionEl: HTMLElement,
  resizer: HTMLElement,
  event: PointerEvent,
): void {
  event.preventDefault()
  resizer.classList.add('workspace-region__resizer--active')
  regionEl.classList.add('workspace-region--resizing')
  const document = resizer.ownerDocument
  const startX = event.clientX
  const startWidth = workspace.getRegionState(kind).width
  let finalWidth = startWidth

  const onMove = (moveEvent: PointerEvent) => {
    const delta = kind === 'left'
      ? moveEvent.clientX - startX
      : startX - moveEvent.clientX
    finalWidth = startWidth + delta
    const collapse = finalWidth <= SIDEBAR_COLLAPSE_THRESHOLD
    regionEl.classList.toggle(
      'workspace-region--collapse-preview',
      collapse,
    )
    const visibleWidth = clamp(
      finalWidth,
      SIDEBAR_MIN_WIDTH,
      SIDEBAR_MAX_WIDTH,
    )
    regionEl.style.setProperty('--region-width', `${visibleWidth}px`)
  }
  const finish = (persist: boolean) => {
    resizer.classList.remove('workspace-region__resizer--active')
    regionEl.classList.remove('workspace-region--resizing')
    regionEl.classList.remove('workspace-region--collapse-preview')
    document.removeEventListener('pointermove', onMove)
    document.removeEventListener('pointerup', onUp)
    document.removeEventListener('pointercancel', onCancel)
    if (persist) workspace.setSidebarWidth(kind, finalWidth)
    else regionEl.style.setProperty('--region-width', `${startWidth}px`)
  }
  const onUp = () => finish(true)
  const onCancel = () => finish(false)
  document.addEventListener('pointermove', onMove)
  document.addEventListener('pointerup', onUp)
  document.addEventListener('pointercancel', onCancel)
}

export function startSplitResize(
  workspace: Workspace,
  kind: RegionKind,
  split: SplitNode,
  index: number,
  handle: HTMLElement,
  event: PointerEvent,
): void {
  event.preventDefault()
  const containerEl = handle.parentElement
  if (!containerEl) return
  const rect = containerEl.getBoundingClientRect()
  const containerSize = split.direction === 'horizontal' ? rect.width : rect.height
  const startPosition = split.direction === 'horizontal'
    ? event.clientX
    : event.clientY
  const startSizes = [...split.sizes]
  const before = index
  const after = index + 1
  let lastSizes = startSizes
  handle.classList.add('pane-split__handle--active')

  const onMove = (moveEvent: PointerEvent) => {
    const position = split.direction === 'horizontal'
      ? moveEvent.clientX
      : moveEvent.clientY
    const deltaFraction = (position - startPosition) / containerSize
    const pairTotal = startSizes[before] + startSizes[after]
    const newBefore = clamp(
      startSizes[before] + deltaFraction,
      MIN_PANE_FRACTION,
      pairTotal - MIN_PANE_FRACTION,
    )
    const sizes = [...startSizes]
    sizes[before] = newBefore
    sizes[after] = pairTotal - newBefore
    lastSizes = sizes
    workspace.resizeSplitIn(kind, split.id, sizes, false)
  }
  const onUp = () => {
    handle.ownerDocument.removeEventListener('pointermove', onMove)
    handle.ownerDocument.removeEventListener('pointerup', onUp)
    workspace.resizeSplitIn(kind, split.id, lastSizes, true)
  }
  handle.ownerDocument.addEventListener('pointermove', onMove)
  handle.ownerDocument.addEventListener('pointerup', onUp)
}
