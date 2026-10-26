import { Annotation, Transaction, type EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { parseDocument } from 'yaml'
import { formatTimestamp } from '../../../../metadata/parseFrontmatter.ts'
import { dateFromFilePrefix } from '../../../../metadata/fileDate.ts'
import { frontmatterStateField } from '../../../../lib/cm6/frontmatterState.ts'
import { isDateIgnored } from '../../../../settings/managedDates.ts'

/** 标记保存流程内部的 frontmatter 同步，避免再次触发自动保存。 */
export const frontmatterSaveSync = Annotation.define<boolean>()

interface ManagedChange {
  from: number
  to?: number
  insert: string
}

/** Keep unchanged delimiters/body boundaries out of automatic save transactions. */
function minimalChanges(state: EditorState, changes: ManagedChange[]): ManagedChange[] {
  return changes.flatMap(change => {
    const old = state.sliceDoc(change.from, change.to ?? change.from)
    let start = 0
    while (start < old.length && start < change.insert.length && old[start] === change.insert[start]) start++
    let end = old.length, insertEnd = change.insert.length
    while (end > start && insertEnd > start && old[end - 1] === change.insert[insertEnd - 1]) { end--; insertEnd-- }
    return start === end && start === insertEnd ? [] : [{
      from: change.from + start, to: change.from + end, insert: change.insert.slice(start, insertEnd),
    }]
  })
}

export function managedFrontmatterChanges(
  state: EditorState,
  path: string,
  now: Date = new Date(),
  ignoredFolders: readonly string[] = [],
): ManagedChange[] {
  if (isDateIgnored(path, ignoredFolders)) return []
  const frontmatter = state.field(frontmatterStateField)
  const timestamp = formatTimestamp(now.getTime())
  const dated = dateFromFilePrefix(path)

  if (!frontmatter.range) {
    const fields = [`created: ${timestamp}`, `updated: ${timestamp}`]
    if (dated) fields.push(`dated: ${dated}`)
    const separator = state.doc.length === 0 ? '' : '\n'
    return [{
      from: 0,
      insert: `---\n${fields.join('\n')}\n---\n${separator}`,
    }]
  }

  const bodyFrom = skipBlankLines(state, frontmatter.range.blockTo)
  const document = parseDocument(frontmatter.yaml)
  if (document.errors.length === 0) {
    if (!document.has('created')) document.set('created', timestamp)
    document.set('updated', timestamp)
    if (dated) document.set('dated', dated)
    const yaml = document.toString({ lineWidth: 0 }).trimEnd()
    const separator = bodyFrom < state.doc.length ? '\n\n' : '\n'
    return minimalChanges(state, [{
      from: frontmatter.range.blockFrom,
      to: bodyFrom,
      insert: `---\n${yaml}\n---${separator}`,
    }])
  }

  const changes: ManagedChange[] = []
  const additions: string[] = []
  const update = (key: string, value: string) => {
    const range = frontmatter.fieldRanges.get(key)
    if (range) changes.push({ ...range, insert: `${key}: ${value}` })
    else additions.push(`${key}: ${value}`)
  }

  if (!frontmatter.fieldRanges.has('created'))
    additions.push(`created: ${timestamp}`)
  update('updated', timestamp)
  if (dated) update('dated', dated)
  if (additions.length > 0) {
    changes.push({
      from: frontmatter.range.yamlTo,
      insert: `${additions.join('\n')}\n`,
    })
  }
  changes.push({
    from: frontmatter.range.blockTo,
    to: bodyFrom,
    insert: bodyFrom < state.doc.length ? '\n' : '',
  })
  return minimalChanges(state, changes.sort((left, right) => left.from - right.from))
}

function skipBlankLines(state: EditorState, from: number): number {
  let offset = from
  while (offset < state.doc.length && state.doc.sliceString(offset, offset + 1) === '\n')
    offset++
  return offset
}

export function applyManagedFrontmatter(
  view: EditorView,
  path: string,
  now: Date = new Date(),
  ignoredFolders: readonly string[] = [],
): boolean {
  const changes = managedFrontmatterChanges(view.state, path, now, ignoredFolders)
  if (changes.length === 0) return false
  const changeSet = view.state.changes(changes)
  view.dispatch({
    changes: changeSet,
    // A cursor at offset zero belongs to the body when frontmatter is first inserted.
    selection: view.state.selection.map(changeSet, 1),
    annotations: [frontmatterSaveSync.of(true), Transaction.addToHistory.of(false)],
  })
  return true
}
