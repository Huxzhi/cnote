import {
  CNOTE_DRAG_MIME,
  parseDragPayload,
  type DragPayload,
  type DragSession,
  type DropZone,
} from './types.ts'

/**
 * App-scoped drag session and document-level drop router.
 * Sources describe the payload; the deepest accepting drop zone owns the action.
 */
export class DragManager {
  private readonly doc: Document | null
  private zones = new WeakMap<EventTarget, DropZone>()
  private session: DragSession | null = null
  private activeZone: DropZone | null = null
  private activePayload: DragPayload | null = null

  constructor(doc: Document | null) {
    this.doc = doc
    doc?.addEventListener('dragover', this.handleDragOver)
    doc?.addEventListener('drop', this.handleDrop)
    doc?.addEventListener('dragleave', this.handleDragLeave)
    doc?.addEventListener('dragend', this.handleDragEnd)
  }

  setPayload(
    transfer: DataTransfer,
    payload: DragPayload,
    sourceEl: HTMLElement | null = null,
  ): void {
    this.session = { payload, sourceEl }
    transfer.effectAllowed = 'copyMove'
    transfer.setData(CNOTE_DRAG_MIME, JSON.stringify(payload))
  }

  getPayload(transfer: DataTransfer | null): DragPayload | null {
    if (this.session) return this.session.payload
    if (!transfer) return null
    return parseDragPayload(transfer.getData(CNOTE_DRAG_MIME))
  }

  getSession(): DragSession | null {
    return this.session
  }

  clearSession(): void {
    this.session = null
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
    this.clearSession()
    this.doc?.removeEventListener('dragover', this.handleDragOver)
    this.doc?.removeEventListener('drop', this.handleDrop)
    this.doc?.removeEventListener('dragleave', this.handleDragLeave)
    this.doc?.removeEventListener('dragend', this.handleDragEnd)
    this.zones = new WeakMap()
  }

  private readonly handleDragOver = (event: DragEvent): void => {
    const payload = this.getPayload(event.dataTransfer)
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
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = typeof zone.dropEffect === 'function'
        ? zone.dropEffect(payload)
        : zone.dropEffect ?? 'move'
    }
    if (this.activeZone !== zone) this.clearPreview()
    this.activeZone = zone
    this.activePayload = payload
    zone.preview(intent, payload)
  }

  private readonly handleDrop = (event: DragEvent): void => {
    const payload = this.getPayload(event.dataTransfer)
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
    this.clearSession()
  }

  private readonly handleDragLeave = (event: DragEvent): void => {
    if (event.relatedTarget === null) this.clearPreview()
  }

  private readonly handleDragEnd = (): void => {
    this.clearPreview()
    this.clearSession()
  }

  private clearPreview(): void {
    this.activeZone?.preview(null, this.activePayload)
    this.activeZone = null
    this.activePayload = null
  }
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
