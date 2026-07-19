import {
  startCompletion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete'
import type { EditorView } from '@codemirror/view'
import {
  isTaskLine,
  nextMondayISO,
  offsetISO,
} from '../../../../lib/cm6/listsField.ts'

const FIELD_KEYS = ['due', 'completion', 'priority'] as const
const PRIORITY_VALUES = ['high', 'medium', 'low'] as const
const VALUE_TRIGGER_RE = /\[(due|completion|priority)::([^\]\n]*)$/
const DATE_OPTIONS = [
  { label: '今天', resolve: () => offsetISO(0) },
  { label: '明天', resolve: () => offsetISO(1) },
  { label: '后天', resolve: () => offsetISO(2) },
  { label: '昨天', resolve: () => offsetISO(-1) },
  { label: '一周后', resolve: () => offsetISO(7) },
  { label: '上周', resolve: () => offsetISO(-7) },
  { label: '下周一', resolve: () => nextMondayISO() },
]

export function fieldCompletionSource(
  ctx: CompletionContext,
): CompletionResult | null {
  const line = ctx.state.doc.lineAt(ctx.pos)
  if (!isTaskLine(line.text)) return null
  const match = ctx.matchBefore(/\[\w*$/)
  if (!match) return null
  const bracket = match.from
  if (bracket > 0 && ctx.state.sliceDoc(bracket - 1, bracket) === '[')
    return null
  return {
    from: bracket + 1,
    options: FIELD_KEYS.map((key) => ({
      label: key,
      type: 'property',
      apply: (view: EditorView, _completion: unknown, from: number, to: number) => {
        const insert = `${key}:: ]`
        view.dispatch({
          changes: { from, to, insert },
          selection: { anchor: from + insert.length - 1 },
        })
        startCompletion(view)
      },
    })),
  }
}

export function valueCompletionSource(
  ctx: CompletionContext,
): CompletionResult | null {
  const line = ctx.state.doc.lineAt(ctx.pos)
  if (!isTaskLine(line.text)) return null
  const match = ctx.matchBefore(VALUE_TRIGGER_RE)
  if (!match) return null
  const parsed = VALUE_TRIGGER_RE.exec(match.text)
  if (!parsed) return null
  const field = parsed[1]
  let valueStart = match.from + match.text.indexOf('::') + 2
  while (ctx.state.sliceDoc(valueStart, valueStart + 1) === ' ') valueStart++
  if (field === 'priority') {
    return {
      from: valueStart,
      options: PRIORITY_VALUES.map((value) => ({
        label: value,
        type: 'enum',
      })),
    }
  }
  return {
    from: valueStart,
    options: DATE_OPTIONS.map((option) => {
      const date = option.resolve()
      return {
        label: option.label,
        detail: date,
        apply: date,
        type: 'text',
      }
    }),
  }
}
