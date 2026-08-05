export const CNOTE_DRAG_MIME = 'application/x-cnote-drag'

export interface VaultEntryDragData {
  name: string
  path: string
  kind: 'file' | 'folder'
}

export type DragPayload =
  | { kind: 'leaf'; leafId: string }
  | { kind: 'vault-entry'; entry: VaultEntryDragData }
  | { kind: 'view-type'; viewType: string; title: string; state?: unknown }
  | {
      kind: 'view-component'
      sourceLeafId: string
      componentId: string
    }

export type DropIntent =
  | { kind: 'insert-tab'; tabsId: string; index: number }
  | { kind: 'split-pane'; tabsId: string; edge: 'top' | 'bottom' | 'left' | 'right' }
  | { kind: 'move-vault-entry'; targetDir: string }
  | {
      kind: 'insert-component'
      leafId: string
      slotId: string
      index: number
    }

export interface DragSession {
  payload: DragPayload
  sourceEl: HTMLElement | null
}

let activeSession: DragSession | null = null

export function setDragPayload(
  transfer: DataTransfer,
  payload: DragPayload,
  sourceEl: HTMLElement | null = null,
): void {
  activeSession = { payload, sourceEl }
  transfer.effectAllowed = 'copyMove'
  transfer.setData(CNOTE_DRAG_MIME, JSON.stringify(payload))
}

export function getDragPayload(
  transfer: DataTransfer | null,
): DragPayload | null {
  if (activeSession) return activeSession.payload
  if (!transfer) return null
  return parseDragPayload(transfer.getData(CNOTE_DRAG_MIME))
}

export function getDragSession(): DragSession | null {
  return activeSession
}

export function clearDragSession(): void {
  activeSession = null
}

export function parseDragPayload(raw: string): DragPayload | null {
  if (!raw) return null
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  switch (record.kind) {
    case 'leaf':
      return typeof record.leafId === 'string'
        ? { kind: 'leaf', leafId: record.leafId }
        : null
    case 'vault-entry': {
      const entry = record.entry
      if (!entry || typeof entry !== 'object') return null
      const candidate = entry as Record<string, unknown>
      if (
        typeof candidate.name !== 'string' ||
        typeof candidate.path !== 'string' ||
        (candidate.kind !== 'file' && candidate.kind !== 'folder')
      ) return null
      return {
        kind: 'vault-entry',
        entry: {
          name: candidate.name,
          path: candidate.path,
          kind: candidate.kind,
        },
      }
    }
    case 'view-type':
      return typeof record.viewType === 'string' && typeof record.title === 'string'
        ? {
            kind: 'view-type',
            viewType: record.viewType,
            title: record.title,
            ...('state' in record ? { state: record.state } : {}),
          }
        : null
    case 'view-component':
      return typeof record.sourceLeafId === 'string' &&
        typeof record.componentId === 'string'
        ? {
            kind: 'view-component',
            sourceLeafId: record.sourceLeafId,
            componentId: record.componentId,
          }
        : null
    default:
      return null
  }
}

export interface DropZone {
  accepts(payload: DragPayload): boolean
  resolve(event: DragEvent, payload: DragPayload): DropIntent | null
  preview(intent: DropIntent | null, payload: DragPayload | null): void
  drop(intent: DropIntent, payload: DragPayload, event: DragEvent): void
  dropEffect?: DataTransfer['dropEffect']
}

/**
 * 文档级路由器：从事件的 composedPath 最深处向外选择第一个接受 payload
 * 的 Drop Zone，避免 View 内部落点被 Workspace 外层落点抢占。
 */
export class DropRouter {
  private readonly doc: Document
  private zones = new WeakMap<EventTarget, DropZone>()
  private activeZone: DropZone | null = null
  private activePayload: DragPayload | null = null

  constructor(doc: Document) {
    this.doc = doc
    doc.addEventListener('dragover', this.handleDragOver)
    doc.addEventListener('drop', this.handleDrop)
    doc.addEventListener('dragleave', this.handleDragLeave)
    doc.addEventListener('dragend', this.handleDragEnd)
  }

  register(element: HTMLElement, zone: DropZone): () => void {
    this.zones.set(element, zone)
    return () => {
      if (this.zones.get(element) === zone) this.zones.delete(element)
      if (this.activeZone === zone) this.clearPreview()
    }
  }

  dispose(): void {
    this.clearPreview()
    this.doc.removeEventListener('dragover', this.handleDragOver)
    this.doc.removeEventListener('drop', this.handleDrop)
    this.doc.removeEventListener('dragleave', this.handleDragLeave)
    this.doc.removeEventListener('dragend', this.handleDragEnd)
  }

  private readonly handleDragOver = (event: DragEvent): void => {
    const payload = getDragPayload(event.dataTransfer)
    if (!payload) {
      this.clearPreview()
      return
    }
    const zone = findAcceptingDropZone(
      event.composedPath(),
      payload,
      (target) => this.zones.get(target) ?? null,
    )
    const intent = zone?.resolve(event, payload) ?? null
    if (!zone || !intent) {
      this.clearPreview()
      return
    }
    event.preventDefault()
    if (event.dataTransfer)
      event.dataTransfer.dropEffect = zone.dropEffect ?? 'move'
    if (this.activeZone !== zone) this.clearPreview()
    this.activeZone = zone
    this.activePayload = payload
    zone.preview(intent, payload)
  }

  private readonly handleDrop = (event: DragEvent): void => {
    const payload = getDragPayload(event.dataTransfer)
    if (!payload) {
      this.clearPreview()
      return
    }
    const zone = findAcceptingDropZone(
      event.composedPath(),
      payload,
      (target) => this.zones.get(target) ?? null,
    )
    const intent = zone?.resolve(event, payload) ?? null
    if (!zone || !intent) {
      this.clearPreview()
      return
    }
    event.preventDefault()
    this.clearPreview()
    zone.drop(intent, payload, event)
    clearDragSession()
  }

  private readonly handleDragLeave = (event: DragEvent): void => {
    if (event.relatedTarget === null) this.clearPreview()
  }

  private readonly handleDragEnd = (): void => {
    this.clearPreview()
    clearDragSession()
  }

  private clearPreview(): void {
    this.activeZone?.preview(null, this.activePayload)
    this.activeZone = null
    this.activePayload = null
  }
}

const documentRouters = new WeakMap<Document, DropRouter>()

export function getDropRouter(doc: Document): DropRouter {
  const existing = documentRouters.get(doc)
  if (existing) return existing
  const router = new DropRouter(doc)
  documentRouters.set(doc, router)
  return router
}

export function findAcceptingDropZone(
  path: EventTarget[],
  payload: DragPayload,
  lookup: (target: EventTarget) => DropZone | null,
): DropZone | null {
  for (const target of path) {
    const zone = lookup(target)
    if (zone?.accepts(payload)) return zone
  }
  return null
}
