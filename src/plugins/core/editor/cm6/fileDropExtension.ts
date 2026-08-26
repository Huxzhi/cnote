import { EditorView } from '@codemirror/view'
import type { DragManager } from '../../../../drag/DragManager.ts'
import {
  getDraggedVaultEntry,
  hasDraggedVaultEntry,
} from '../../../../drag/vaultEntry.ts'

import { basename } from '../../../../vault/adapters/VaultAdapter.ts'

interface LinkLookup {
  kind: string
  path?: string
}

export function wikiLinkForPath(
  path: string,
  resolveLink?: (target: string) => LinkLookup,
): string {
  const fullTarget = path.replace(/\.md$/i, '')
  const shortTarget = basename(path).replace(/\.md$/i, '')
  const resolution = resolveLink?.(shortTarget)
  const target =
    resolution?.kind === 'resolved' && resolution.path === path
      ? shortTarget
      : fullTarget
  return `[[${target}]]`
}

interface LinkLookup {
  kind: string
  path?: string
}

/** 接受文件树拖入的文件，并在鼠标落点插入 WikiLink。 */
export function createFileDropExtension(
  dragManager: DragManager,
  resolveLink: (target: string) => LinkLookup,
) {
  return EditorView.domEventHandlers({
    dragover(event) {
      if (!hasDraggedVaultEntry(dragManager, event.dataTransfer)) return false
      const entry = getDraggedVaultEntry(dragManager, event.dataTransfer)
      if (entry?.kind !== 'file') return false
      event.preventDefault()
      event.stopPropagation()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
      return true
    },
    drop(event, view) {
      const entry = getDraggedVaultEntry(dragManager, event.dataTransfer)
      if (entry?.kind !== 'file') return false
      const position = view.posAtCoords({ x: event.clientX, y: event.clientY })
      if (position === null) return false
      event.preventDefault()
      event.stopPropagation()
      const insert = wikiLinkForPath(entry.path, resolveLink)
      view.dispatch({
        changes: { from: position, insert },
        selection: { anchor: position + insert.length },
        scrollIntoView: true,
      })
      view.focus()
      return true
    },
  })
}
