import { RangeSetBuilder, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view'
import type { MarkdownEditorExtensionContext } from '../../editor/cm6/extensionRegistry.ts'
import { openTagFilesModal } from '../tagFilesModal.ts'
import { inlineTagsField, type TagMatch } from './inlineTagsField.ts'

export interface NestedTagPart {
  from: number
  to: number
  tag: string
}

export function nestedTagParts(match: TagMatch): NestedTagPart[] {
  const names = match.tag.split('/')
  const parts: NestedTagPart[] = []
  let from = match.from
  let tag = ''
  for (const name of names) {
    if (!name) continue
    tag = tag ? `${tag}/${name}` : name
    const to = from + name.length + 1
    parts.push({ from, to, tag })
    from = to
  }
  return parts
}

function buildDecorations(matches: readonly TagMatch[]): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  for (const match of [...matches].sort((left, right) => left.from - right.from)) {
    for (const part of nestedTagParts(match)) {
      builder.add(
        part.from,
        part.to,
        Decoration.mark({
          class: 'cm-hashtag cm-hashtag-part',
          attributes: { 'data-tag': part.tag },
        }),
      )
    }
  }
  return builder.finish()
}

const inlineTagDecorations = StateField.define<DecorationSet>({
  create(state) {
    return buildDecorations(state.field(inlineTagsField))
  },
  update(decorations, transaction) {
    if (!transaction.docChanged)
      return decorations.map(transaction.changes)
    return buildDecorations(transaction.state.field(inlineTagsField))
  },
  provide: (field) => EditorView.decorations.from(field),
})

const inlineTagTheme = EditorView.baseTheme({
  // Lezer may nest highlighted spans inside the tag mark, so the descendant
  // selector keeps the whole nested tag visually consistent.
  '.cm-hashtag, .cm-hashtag *': {
    color: 'var(--color-accent) !important',
  },
  '.cm-hashtag': {
    cursor: 'pointer',
  },
  '.cm-hashtag-part:hover': {
    textDecoration: 'underline',
    textUnderlineOffset: '3px',
  },
})

/** Complete CM6 extension owned and registered by TagsPlugin. */
export function createInlineTagExtension(
  context: MarkdownEditorExtensionContext,
) {
  return [
    inlineTagsField,
    inlineTagDecorations,
    inlineTagTheme,
    EditorView.domEventHandlers({
      click(event, view) {
        if (event.button !== 0) return false
        const target = event.target as Element | null
        const part = target?.closest?.(
          '.cm-hashtag-part[data-tag]',
        ) as HTMLElement | null | undefined
        const tag = part?.dataset.tag
        if (!tag) return false
        if (!context.app.metadataCache.initialized) return false
        event.preventDefault()
        event.stopPropagation()
        openTagFilesModal(
          view.dom.ownerDocument.body,
          tag,
          context.app.metadataCache.values(),
          context.openFile,
        )
        return true
      },
    }),
  ]
}
