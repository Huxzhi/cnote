import type { OrderedExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { AppState, BinaryFiles } from '@excalidraw/excalidraw/types'

export interface ExcalidrawScene {
  type: 'excalidraw'
  version?: number
  source?: string
  elements: readonly OrderedExcalidrawElement[]
  appState?: Partial<AppState>
  files?: BinaryFiles
}

export function parseExcalidrawScene(content: string): ExcalidrawScene {
  const value: unknown = JSON.parse(content)
  if (!value || typeof value !== 'object') throw new Error('场景不是 JSON 对象')
  const scene = value as Partial<ExcalidrawScene>
  if (scene.type !== 'excalidraw' || !Array.isArray(scene.elements)) {
    throw new Error('不是有效的 Excalidraw 场景')
  }
  return {
    type: 'excalidraw',
    version: scene.version,
    source: scene.source,
    elements: scene.elements,
    appState: scene.appState,
    files: scene.files,
  }
}
