import { RangeSetBuilder, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view'
import { inlineTagsField, type TagMatch } from '../../../../lib/cm6/inlineTagsField.ts'

function buildDecos(matches: readonly TagMatch[]): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  for (const { from, to } of [...matches].sort((a, b) => a.from - b.from))
    builder.add(from, to, Decoration.mark({ class: 'cm-hashtag' }))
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
