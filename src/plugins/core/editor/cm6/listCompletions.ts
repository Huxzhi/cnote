import {
  startCompletion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete'
import type { EditorView } from '@codemirror/view'
import {
  isTaskLine,
  listsField,
  nextMondayISO,
  offsetISO,
} from '../../../../lib/cm6/listsField.ts'

const FIELD_KEYS = [
  { key: 'area', detail: '责任领域' },
  { key: 'project', detail: '关联项目' },
  { key: 'due', detail: '截止日期' },
  { key: 'completion', detail: '完成日期' },
  { key: 'priority', detail: '优先级' },
] as const
const PRIORITY_VALUES = ['high', 'medium', 'low'] as const
const VALUE_TRIGGER_RE = /\[([^\[\]\n:]+?)::([^\]\n]*)$/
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
  getPropertyKeys: PropertyKeyProvider = () => [],
): CompletionResult | null {
  const line = ctx.state.doc.lineAt(ctx.pos)
  if (!isTaskLine(line.text)) return null
  const match = ctx.matchBefore(/\[[^\[\]\n:]*$/)
  if (!match) return null
  const bracket = match.from
  if (bracket > 0 && ctx.state.sliceDoc(bracket - 1, bracket) === '[')
    return null
  const details = new Map<string, string>(
    FIELD_KEYS.map(({ key, detail }) => [key, detail]),
  )
  const keys = new Set<string>(FIELD_KEYS.map(({ key }) => key))
  for (const property of getPropertyKeys()) {
    const key = property.trim().toLocaleLowerCase()
    if (key) keys.add(key)
  }
  return {
    from: bracket + 1,
    options: [...keys].map((key) => ({
      label: key,
      detail: details.get(key) ?? '已有属性',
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

export type PropertyKeyProvider = () => readonly string[]

export type PropertyValueProvider = (
  property: string,
) => readonly string[]

export function createFieldCompletionSource(
  getPropertyKeys: PropertyKeyProvider = () => [],
): (ctx: CompletionContext) => CompletionResult | null {
  return (ctx) => fieldCompletionSource(ctx, getPropertyKeys)
}

export function createValueCompletionSource(
  getPropertyValues: PropertyValueProvider = () => [],
): (ctx: CompletionContext) => CompletionResult | null {
  return (ctx) => valueCompletionSource(ctx, getPropertyValues)
}

export function valueCompletionSource(
  ctx: CompletionContext,
  getPropertyValues: PropertyValueProvider = () => [],
): CompletionResult | null {
  const line = ctx.state.doc.lineAt(ctx.pos)
  if (!isTaskLine(line.text)) return null
  const match = ctx.matchBefore(VALUE_TRIGGER_RE)
  if (!match) return null
  const parsed = VALUE_TRIGGER_RE.exec(match.text)
  if (!parsed) return null
  const field = parsed[1].trim().toLocaleLowerCase()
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
  if (field !== 'due' && field !== 'completion') {
    const values = new Set(getPropertyValues(field))
    for (const item of ctx.state.field(listsField, false) ?? []) {
      const value = propertyValue(item.fields, field)
      if (value) values.add(value)
    }
    return {
      from: valueStart,
      options: [...values]
        .sort((left, right) => left.localeCompare(right, 'zh-CN'))
        .map((value) => ({
          label: value,
          detail: `已有 ${field}`,
          type: 'text',
        })),
      validFor: /^[^\]\n]*$/,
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

function propertyValue(
  fields: Readonly<Record<string, string>>,
  property: string,
): string | null {
  const key = property.toLocaleLowerCase()
  for (const [name, value] of Object.entries(fields)) {
    if (name.trim().toLocaleLowerCase() !== key) continue
    const normalized = value.trim()
    return normalized || null
  }
  return null
}
