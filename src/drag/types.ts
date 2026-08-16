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
  | {
      kind: 'split-pane'
      tabsId: string
      edge: 'top' | 'bottom' | 'left' | 'right'
    }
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

export interface DropZone {
  accepts(payload: DragPayload): boolean
  resolve(event: DragEvent, payload: DragPayload): DropIntent | null
  preview(intent: DropIntent | null, payload: DragPayload | null): void
  drop(intent: DropIntent, payload: DragPayload, event: DragEvent): void
  dropEffect?: DataTransfer['dropEffect'] | (
    (payload: DragPayload) => DataTransfer['dropEffect']
  )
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
