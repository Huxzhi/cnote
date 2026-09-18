import { syntaxTree } from '@codemirror/language'
import {
  type EditorState,
  type Range,
  StateField,
  StateEffect,
} from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
} from '@codemirror/view'
import type { MetadataCache } from '../../../metadata/metadataCache.ts'
import { refreshMarkdownEditorExtensions } from '../editor/cm6/extensionRegistry.ts'
import { renderBase } from './baseRenderer.ts'

const selectBaseView = StateEffect.define<{ position: number; name: string }>()

export interface BaseCodeBlockOptions {
  metadata: MetadataCache
  openFile: (path: string) => void | Promise<void>
  sourcePath: () => string | undefined
  previewOnly?: boolean
}

class BaseWidget extends WidgetType {
  readonly source: string
  readonly revision: number
  readonly options: BaseCodeBlockOptions
  readonly viewName?: string

  constructor(
    source: string,
    revision: number,
    options: BaseCodeBlockOptions,
    viewName?: string,
  ) {
    super()
    this.source = source
    this.revision = revision
    this.options = options
    this.viewName = viewName
  }

  eq(other: BaseWidget): boolean {
    return (
      other.source === this.source &&
      other.viewName === this.viewName &&
      other.revision === this.revision &&
      other.options.sourcePath() === this.options.sourcePath()
    )
  }

  toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement('div')
    wrapper.className = 'cm-base-widget'
    this.updateDOM(wrapper, view)
    return wrapper
  }

  updateDOM(wrapper: HTMLElement, view: EditorView): boolean {
    renderBase(wrapper, {
      source: this.source,
      metadata: this.options.metadata,
      openFile: this.options.openFile,
      sourcePath: this.options.sourcePath(),
      viewName: this.viewName,
      onViewChange: name => view.dispatch({ effects: selectBaseView.of({ position: view.posAtDOM(wrapper), name }) }),
      onSourceChange: this.options.previewOnly || view.state.readOnly ? undefined : (source, name) => {
        if (view.state.readOnly) return
        const position = view.posAtDOM(wrapper)
        let range: { from: number; to: number } | undefined
        syntaxTree(view.state).iterate({ enter: node => {
          if (node.name !== 'FencedCode' || position < node.from || position > node.to) return
          const from = view.state.doc.lineAt(node.from).to + 1
          const to = view.state.doc.lineAt(node.to).from
          if (view.state.doc.sliceString(from, to) === this.source) range = { from, to }
        } })
        if (!range) throw new Error('代码块已变化，请重新打开过滤条件')
        view.dispatch({
          changes: { ...range, insert: source.endsWith('\n') ? source : `${source}\n` },
          effects: name ? selectBaseView.of({ position, name }) : [],
          userEvent: 'input',
        })
      },
    })
    return true
  }

  ignoreEvent(): boolean {
    return true
  }
}

function buildDecorations(
  state: EditorState,
  revision: number,
  options: BaseCodeBlockOptions,
  views: Map<number, string>,
): DecorationSet {
  const ranges: Range<Decoration>[] = []
  const selection = state.selection.main
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name !== 'FencedCode') return
      const cursor = node.node.cursor()
      let language = ''
      let closeMarkFrom = node.to
      if (cursor.firstChild()) {
        do {
          if (cursor.name === 'CodeInfo')
            language = state.doc
              .sliceString(cursor.from, cursor.to)
              .trim()
              .toLocaleLowerCase()
          else if (
            cursor.name === 'CodeMark' &&
            cursor.from > state.doc.lineAt(node.from).to
          ) closeMarkFrom = cursor.from
        } while (cursor.nextSibling())
      }
      if (language !== 'base') return false
      if (
        !options.previewOnly &&
        selection.from <= node.to &&
        selection.to >= node.from
      ) return false

      const openLine = state.doc.lineAt(node.from)
      const closeLine = state.doc.lineAt(closeMarkFrom)
      const contentFrom = Math.min(openLine.to + 1, state.doc.length)
      const contentTo = Math.max(contentFrom, closeLine.from)
      const source = state.doc.sliceString(contentFrom, contentTo)
      const to = Math.min(node.to + 1, state.doc.length)
      ranges.push(
        Decoration.replace({
          widget: new BaseWidget(source, revision, options, views.get(node.from)),
          block: true,
        }).range(node.from, to),
      )
      return false
    },
  })
  return Decoration.set(ranges, true)
}

export function createBaseCodeBlockExtension(
  options: BaseCodeBlockOptions,
) {
  interface BaseDecorationState {
    decorations: DecorationSet
    revision: number
    views: Map<number, string>
  }
  return StateField.define<BaseDecorationState>({
    create(state) {
      return {
        decorations: buildDecorations(state, 0, options, new Map()),
        revision: 0,
        views: new Map(),
      }
    },
    update(value, transaction) {
      const views = new Map([...value.views].map(([position, name]) => [transaction.changes.mapPos(position), name]))
      let viewChanged = false
      for (const effect of transaction.effects) if (effect.is(selectBaseView)) {
        views.set(effect.value.position, effect.value.name)
        viewChanged = true
      }
      const metadataChanged = transaction.effects.some((effect) =>
        effect.is(refreshMarkdownEditorExtensions),
      )
      const selectionChanged =
        !options.previewOnly &&
        (
          transaction.state.selection.main.from !==
            transaction.startState.selection.main.from ||
          transaction.state.selection.main.to !==
            transaction.startState.selection.main.to
        )
      if (
        transaction.docChanged ||
        viewChanged ||
        selectionChanged ||
        metadataChanged
      ) {
        const revision = value.revision + (metadataChanged ? 1 : 0)
        return {
          decorations: buildDecorations(
            transaction.state,
            revision,
            options,
            views,
          ),
          revision,
          views,
        }
      }
      return {
        decorations: value.decorations.map(transaction.changes),
        revision: value.revision,
        views,
      }
    },
    provide: (field) =>
      EditorView.decorations.from(field, (value) => value.decorations),
  })
}
