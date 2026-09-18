import { syntaxTree } from '@codemirror/language'
import {
  type EditorState,
  type Range,
  StateField,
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

  constructor(
    source: string,
    revision: number,
    options: BaseCodeBlockOptions,
  ) {
    super()
    this.source = source
    this.revision = revision
    this.options = options
  }

  eq(other: BaseWidget): boolean {
    return (
      other.source === this.source &&
      other.revision === this.revision &&
      other.options.sourcePath() === this.options.sourcePath()
    )
  }

  toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement('div')
    wrapper.className = 'cm-base-widget'
    renderBase(wrapper, {
      source: this.source,
      metadata: this.options.metadata,
      openFile: this.options.openFile,
      sourcePath: this.options.sourcePath(),
      onSourceChange: this.options.previewOnly || view.state.readOnly ? undefined : (source) => {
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
        view.dispatch({ changes: { ...range, insert: source.endsWith('\n') ? source : `${source}\n` }, userEvent: 'input' })
      },
    })
    return wrapper
  }

  ignoreEvent(): boolean {
    return true
  }
}

function buildDecorations(
  state: EditorState,
  revision: number,
  options: BaseCodeBlockOptions,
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
          widget: new BaseWidget(source, revision, options),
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
  }
  return StateField.define<BaseDecorationState>({
    create(state) {
      return {
        decorations: buildDecorations(state, 0, options),
        revision: 0,
      }
    },
    update(value, transaction) {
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
        selectionChanged ||
        metadataChanged
      ) {
        const revision = value.revision + (metadataChanged ? 1 : 0)
        return {
          decorations: buildDecorations(
            transaction.state,
            revision,
            options,
          ),
          revision,
        }
      }
      return {
        decorations: value.decorations.map(transaction.changes),
        revision: value.revision,
      }
    },
    provide: (field) =>
      EditorView.decorations.from(field, (value) => value.decorations),
  })
}
