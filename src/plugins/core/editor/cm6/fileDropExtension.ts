import { EditorView } from '@codemirror/view'
import {
  getDraggedVaultEntry,
  hasDraggedVaultEntry,
  wikiLinkForPath,
} from '../../../../fileDrag.ts'

interface LinkLookup {
  kind: string
  path?: string
}

/** 接受文件树拖入的文件，并在鼠标落点插入 WikiLink。 */
export function createFileDropExtension(
  resolveLink: (target: string) => LinkLookup,
) {
  return EditorView.domEventHandlers({
  dragover(event) {
    if (!hasDraggedVaultEntry(event.dataTransfer)) return false
    const entry = getDraggedVaultEntry(event.dataTransfer)
    if (entry?.kind !== 'file') return false
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    return true
  },
  drop(event, view) {
    const entry = getDraggedVaultEntry(event.dataTransfer)
    if (entry?.kind !== 'file') return false
    const position = view.posAtCoords({ x: event.clientX, y: event.clientY })
    if (position === null) return false
    event.preventDefault()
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
