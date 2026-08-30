import { StateEffect, StateField } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from '@codemirror/view'
import type { MarkdownEditorExtensionContext } from '../editor/cm6/extensionRegistry.ts'
import { refreshMarkdownEditorExtensions } from '../editor/cm6/extensionRegistry.ts'
import { parseRecallItems, type RecallItem } from './recallSyntax.ts'

interface RecallFieldValue {
  active: boolean
  revealed: ReadonlySet<string>
  decorations: DecorationSet
}

const toggleRecallItem = StateEffect.define<string>()

class RecallMaskWidget extends WidgetType {
  private readonly key: string
  private readonly kind: RecallItem['kind']

  constructor(
    key: string,
    kind: RecallItem['kind'],
  ) {
    super()
    this.key = key
    this.kind = kind
  }

  eq(other: RecallMaskWidget): boolean {
    return other.key === this.key && other.kind === this.kind
  }

  toDOM(view: EditorView): HTMLElement {
    const button = view.dom.ownerDocument.createElement('button')
    button.type = 'button'
    button.className = `cm-recall-mask cm-recall-mask--${this.kind}`
    button.dataset.recallKey = this.key
    button.textContent = this.kind === 'concept' ? '显示答案' : '••••'
    button.title = '点击翻转'
    button.setAttribute('aria-label', '显示回忆答案')
    return button
  }

  ignoreEvent(): boolean {
    return false
  }
}

export function createRecallExtension(
  context: MarkdownEditorExtensionContext,
) {
  const recallField = StateField.define<RecallFieldValue>({
    create(state) {
      const active = isRecallMode(context.getViewState())
      const revealed = new Set<string>()
      return {
        active,
        revealed,
        decorations: buildRecallDecorations(
          state.doc.toString(),
          active,
          revealed,
        ),
      }
    },
    update(value, transaction) {
      const active = isRecallMode(context.getViewState())
      const modeChanged = active !== value.active
      const refresh = transaction.effects.some((effect) =>
        effect.is(refreshMarkdownEditorExtensions))
      const toggles = transaction.effects
        .filter((effect) => effect.is(toggleRecallItem))
        .map((effect) => effect.value)
      if (!transaction.docChanged && !modeChanged && !refresh && toggles.length === 0)
        return value

      const revealed = transaction.docChanged || modeChanged
        ? new Set<string>()
        : new Set(value.revealed)
      for (const key of toggles) {
        if (revealed.has(key)) revealed.delete(key)
        else revealed.add(key)
      }
      return {
        active,
        revealed,
        decorations: buildRecallDecorations(
          transaction.state.doc.toString(),
          active,
          revealed,
        ),
      }
    },
    provide: (field) => EditorView.decorations.from(
      field,
      (value) => value.decorations,
    ),
  })

  return [
    recallField,
    recallTheme,
    EditorView.domEventHandlers({
      click(event, view) {
        if (event.button !== 0 || !isRecallMode(context.getViewState()))
          return false
        const target = event.target as Element | null
        const item = target?.closest?.<HTMLElement>('[data-recall-key]')
        const key = item?.dataset.recallKey
        if (!key) return false
        event.preventDefault()
        event.stopPropagation()
        view.dispatch({ effects: toggleRecallItem.of(key) })
        return true
      },
    }),
  ]
}

export function isRecallMode(state: unknown): boolean {
  return isRecord(state) && state.mode === 'view' && state.recall === true
}

export function withRecallMode(state: unknown, enabled: boolean): unknown {
  const next = isRecord(state) ? { ...state } : {}
  if (enabled) {
    next.mode = 'view'
    next.recall = true
  }
  else delete next.recall
  return next
}

function buildRecallDecorations(
  document: string,
  active: boolean,
  revealed: ReadonlySet<string>,
): DecorationSet {
  if (!active) return Decoration.none
  const ranges = []
  for (const item of parseRecallItems(document)) {
    const key = recallItemKey(item)
    if (item.kind === 'concept') {
      ranges.push(
        Decoration.mark({
          class: 'cm-recall-concept-marker',
          attributes: {
            'data-recall-key': key,
            title: revealed.has(key) ? '点击再次遮挡' : '点击显示答案',
          },
        }).range(item.markerFrom, item.markerTo),
      )
    }
    if (!revealed.has(key)) {
      ranges.push(
        Decoration.replace({
          widget: new RecallMaskWidget(key, item.kind),
        }).range(item.from, item.to),
      )
      continue
    }

    if (item.kind === 'concept') {
      ranges.push(
        Decoration.mark({
          class: 'cm-recall-answer cm-recall-answer--concept',
        }).range(item.from, item.to),
      )
      continue
    }

    ranges.push(
      Decoration.replace({}).range(item.from, item.contentFrom),
      Decoration.mark({
        class: 'cm-recall-answer cm-recall-answer--cloze',
        attributes: { 'data-recall-key': key, title: '点击再次遮罩' },
      }).range(item.contentFrom, item.contentTo),
      Decoration.replace({}).range(item.contentTo, item.to),
    )
  }
  return Decoration.set(ranges, true)
}

function recallItemKey(item: RecallItem): string {
  return `${item.kind}:${item.from}:${item.to}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const recallTheme = EditorView.baseTheme({
  '.cm-recall-mask': {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: '1.45em',
    boxSizing: 'border-box',
    padding: '0 8px',
    border: '1px solid color-mix(in srgb, var(--color-accent) 38%, transparent)',
    borderRadius: '4px',
    background: 'color-mix(in srgb, var(--color-accent) 16%, var(--color-surface-raised))',
    color: 'var(--color-text-muted)',
    font: 'inherit',
    fontSize: '0.86em',
    lineHeight: '1.2',
    cursor: 'pointer',
    verticalAlign: 'baseline',
  },
  '.cm-recall-mask:hover': {
    borderColor: 'var(--color-accent)',
    color: 'var(--color-text)',
  },
  '.cm-recall-mask--concept': {
    minWidth: '88px',
  },
  '.cm-recall-mask--cloze': {
    minWidth: '54px',
    letterSpacing: '2px',
  },
  '.cm-recall-answer': {
    borderRadius: '3px',
    background: 'color-mix(in srgb, var(--color-accent) 13%, transparent)',
  },
  '.cm-recall-answer--cloze': {
    cursor: 'pointer',
  },
  '.cm-recall-answer--cloze:hover': {
    background: 'color-mix(in srgb, var(--color-accent) 22%, transparent)',
  },
  '.cm-recall-concept-marker': {
    borderRadius: '3px',
    color: 'var(--color-accent)',
    fontWeight: '700',
    cursor: 'pointer',
  },
  '.cm-recall-concept-marker:hover': {
    background: 'color-mix(in srgb, var(--color-accent) 18%, transparent)',
  },
})
