import { RangeSetBuilder, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view'
import { inlineTagsField, type TagMatch } from '../../../../lib/cm6/inlineTagsField.ts'

export interface NestedTagPart {
  from: number
  to: number
  tag: string
}

/**
 * Split #project/work/ui into independently clickable prefix segments:
 * #project -> project, /work -> project/work, /ui -> project/work/ui.
 */
export function nestedTagParts(match: TagMatch): NestedTagPart[] {
  const names = match.tag.split('/')
  const parts: NestedTagPart[] = []
  let from = match.from
  let tag = ''
  for (let index = 0; index < names.length; index++) {
    const name = names[index]
    if (!name) continue
    tag = tag ? `${tag}/${name}` : name
    const to = from + name.length + 1
    parts.push({ from, to, tag })
    from = to
  }
  return parts
}

function buildDecos(matches: readonly TagMatch[]): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  for (const match of [...matches].sort((a, b) => a.from - b.from)) {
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

export const inlineTagDecoField = StateField.define<DecorationSet>({
  create(state) {
    return buildDecos(state.field(inlineTagsField))
  },
  update(decos, transaction) {
    if (!transaction.docChanged) return decos.map(transaction.changes)
    return buildDecos(transaction.state.field(inlineTagsField))
  },
  provide: (field) => EditorView.decorations.from(field),
})

export function createInlineTagExtension(
  openTag: (tag: string) => void,
) {
  return [
    inlineTagDecoField,
    EditorView.domEventHandlers({
      click(event) {
        if (event.button !== 0) return false
        const target = event.target as Element | null
        const part = target?.closest?.(
          '.cm-hashtag-part[data-tag]',
        ) as HTMLElement | null | undefined
        const tag = part?.dataset.tag
        if (!tag) return false
        event.preventDefault()
        event.stopPropagation()
        openTag(tag)
        return true
      },
    }),
  ]
}
