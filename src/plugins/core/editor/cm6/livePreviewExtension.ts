import { syntaxTree } from '@codemirror/language'
import type { SyntaxNode } from '@lezer/common'
import {
  type EditorState,
  type Range,
  RangeSetBuilder,
  StateField,
  countColumn,
} from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view'
import { detectFrontmatter } from '../../../../lib/cm6/frontmatterState.ts'
import {
  completionLineEdit,
  listsField,
  todayISO,
} from '../../../../lib/cm6/listsField.ts'
import { bujoHighlight } from './bujoHighlight.ts'
import type { LinkResolution } from '../../../../metadata/metadataCache.ts'
import { refreshEmbedPreviews } from './embedExtension.ts'
import { createTableEditorExtension } from './tableEditorExtension.ts'
import { webLinkExtension } from './webLinkExtension.ts'
import { TASK_STATUSES } from '../../../../lib/taskStatus.ts'
import { mathPreviewExtension } from './mathPreview.ts'
import { calloutPreviewExtension } from './calloutPreview.ts'
import { parseCalloutHeader } from '../../../../lib/cm6/callout.ts'

// ── Shared decorations ──────────────────────────────────────────────────────

const hide = Decoration.replace({})
const mdLinkMark = Decoration.mark({ class: 'cm-mdlink' })

type ResolveLink = (target: string) => LinkResolution
type OpenLink = (path: string) => void | Promise<void>

export function wikiLinkClass(
  target: string,
  resolveLink: ResolveLink,
): string {
  const resolution = resolveLink(target)
  return resolution.kind === 'resolved'
    ? 'cm-wikilink cm-wikilink--resolved'
    : 'cm-wikilink cm-wikilink--unresolved'
}

export function resolvedWikiLinkPath(
  target: string,
  resolveLink: ResolveLink,
): string | null {
  const resolution = resolveLink(target)
  return resolution.kind === 'resolved' ? resolution.path : null
}

function wikiLinkTargetAt(state: EditorState, position: number): string | null {
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(position, -1)
  while (node && node.name !== 'WikiLink') node = node.parent
  if (!node) return null

  const cursor = node.cursor()
  if (!cursor.firstChild()) return null
  do {
    if (cursor.name === 'WikiLinkTarget')
      return state.doc.sliceString(cursor.from, cursor.to)
  } while (cursor.nextSibling())
  return null
}

// ── Widgets ──────────────────────────────────────────────────────────────────

class CheckboxWidget extends WidgetType {
  readonly status: string
  readonly interactive: boolean

  constructor(status: string, interactive = true) {
    super()
    this.status = status
    this.interactive = interactive
  }

  get checked(): boolean {
    return this.status.toLowerCase() === 'x'
  }

  eq(other: CheckboxWidget) {
    return (
      other.status === this.status &&
      other.interactive === this.interactive
    )
  }

  ignoreEvent(event: Event): boolean {
    // Let the editor's shared context menu handle right-clicks on the widget.
    return event.type !== 'contextmenu'
  }

  toDOM(view: EditorView) {
    const wrapper = document.createElement('span')
    wrapper.className = 'cm-task-control'
    wrapper.dataset.status = this.status
    const label = TASK_STATUSES.find(item => item.marker === this.status.toLowerCase())?.label ?? `任务 [${this.status}]`
    wrapper.title = label
    const el = document.createElement('input')
    el.type = 'checkbox'
    el.checked = this.checked
    el.className = 'cm-task-checkbox'
    el.setAttribute('aria-label', label)
    wrapper.appendChild(el)
    if (!this.checked && this.status !== ' ') {
      wrapper.classList.add('cm-task-control--special')
      const symbol = document.createElement('span')
      symbol.className = 'cm-task-status-symbol'
      symbol.textContent = this.status
      symbol.setAttribute('aria-hidden', 'true')
      wrapper.appendChild(symbol)
    }
    if (!this.interactive) {
      el.disabled = true
      return wrapper
    }
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      // Derive the marker position live from the DOM. A stored position goes
      // stale: CheckboxWidget.eq() compares status, so CM6 reuses this
      // DOM (and its listener) after edits shift the task, leaving a captured
      // position pointing at the wrong line.
      const markerFrom = view.posAtDOM(el)
      const willCheck = !this.checked
      const line = view.state.doc.lineAt(markerFrom)
      const changes: { from: number; to: number; insert: string }[] = [
        {
          from: markerFrom,
          to: markerFrom + 3,
          insert: willCheck ? '[x]' : '[ ]',
        },
      ]
      const edit = completionLineEdit(line.text, willCheck, todayISO())
      if (edit.append) {
        changes.push({ from: line.to, to: line.to, insert: edit.append })
      } else if (edit.remove) {
        changes.push({
          from: line.from + edit.remove.from,
          to: line.from + edit.remove.to,
          insert: '',
        })
      }
      view.dispatch({ changes })
    })
    return wrapper
  }
}

class FencedTopWidget extends WidgetType {
  readonly lang: string

  constructor(lang: string) {
    super()
    this.lang = lang
  }
  eq(other: FencedTopWidget) {
    return other.lang === this.lang
  }
  toDOM() {
    const el = document.createElement('div')
    el.className = 'cm-fenced-top'
    if (this.lang) {
      const label = document.createElement('span')
      label.className = 'cm-fenced-lang'
      label.textContent = this.lang
      el.appendChild(label)
    }
    return el
  }
}

class FencedBottomWidget extends WidgetType {
  eq() {
    return true
  }
  toDOM() {
    const el = document.createElement('div')
    el.className = 'cm-fenced-bottom'
    return el
  }
}

class BulletWidget extends WidgetType {
  eq() {
    return true
  }
  toDOM() {
    const el = document.createElement('span')
    el.className = 'cm-list-bullet'
    return el
  }
}

class HRWidget extends WidgetType {
  toDOM() {
    const el = document.createElement('div')
    el.className = 'cm-hr-widget'
    return el
  }
  eq() {
    return true
  }
}

// ── StateField: block decorations (Blockquote line class + HR) ────────────────

const blockquoteLine = Decoration.line({ class: 'cm-blockquote' })

function buildBlockDecos(
  state: EditorState,
  previewOnly = false,
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const sel = state.selection.main
  const selectionOverlaps = (from: number, to: number) =>
    !previewOnly && sel.from <= to && sel.to >= from
  const seenLines = new Set<number>()
  const fm = detectFrontmatter(state)

  syntaxTree(state).iterate({
    from: 0,
    to: state.doc.length,
    enter(node) {
      if (node.name === 'Blockquote' && parseCalloutHeader(state.doc.lineAt(node.from).text)) return false
      // QuoteMark: add a line-level class for the left border.
      // Must be in StateField (not ViewPlugin) to avoid from-position conflicts
      // with the ViewPlugin's Decoration.replace for the same QuoteMark.
      if (node.name === 'QuoteMark') {
        const line = state.doc.lineAt(node.from)
        if (selectionOverlaps(line.from, line.to)) return
        if (!seenLines.has(line.number)) {
          seenLines.add(line.number)
          builder.add(line.from, line.from, blockquoteLine)
        }
        return
      }

      if (node.name === 'FencedCode') {
        const openLine = state.doc.lineAt(node.from)

        // Find lang (CodeInfo) and closing CodeMark position
        const c = node.node.cursor()
        let lang = ''
        let closeMarkFrom = node.to
        if (c.firstChild()) {
          do {
            if (c.name === 'CodeInfo')
              lang = state.doc.sliceString(c.from, c.to).trim()
            else if (c.name === 'CodeMark' && c.from > openLine.to)
              closeMarkFrom = c.from
          } while (c.nextSibling())
        }
        // `base` code blocks are replaced as one database widget by the Bases
        // extension, so regular fenced-code decorations must not overlap it.
        if (lang.toLocaleLowerCase() === 'base') return false
        const closeLine = state.doc.lineAt(closeMarkFrom)

        const cursorOnOpen = selectionOverlaps(openLine.from, openLine.to)
        const cursorOnClose = selectionOverlaps(closeLine.from, closeLine.to)

        // Opening ``` line → top border widget (hide only if cursor is on that line)
        // 这里没有添加 openLine.to + 1 ，因为第一行被top widget完全覆盖了
        if (!cursorOnOpen) {
          const openTo = Math.min(openLine.to, state.doc.length)
          builder.add(
            openLine.from,
            openTo,
            Decoration.replace({
              widget: new FencedTopWidget(lang),
              block: true,
            }),
          )
        }

        // Code content lines → side-border line class (always, no height change on cursor move)
        const fencedLine = Decoration.line({ class: 'cm-fenced-code-line' })
        for (let n = openLine.number + 1; n < closeLine.number; n++) {
          const ln = state.doc.line(n)
          builder.add(ln.from, ln.from, fencedLine)
        }

        // Closing ``` line → bottom border widget (hide only if cursor is on that line)
        if (!cursorOnClose && closeLine.from > openLine.to) {
          const closeFrom = closeLine.from
          const closeTo = Math.min(closeLine.to + 1, state.doc.length)
          builder.add(
            closeFrom,
            closeTo,
            Decoration.replace({
              widget: new FencedBottomWidget(),
              block: true,
            }),
          )
        }

        return false
      }

      if (node.name === 'HorizontalRule') {
        // Skip HR nodes that are the --- delimiters of a frontmatter block
        if (fm && node.name === 'HorizontalRule' && node.from < fm.blockTo)
          return
        // +1 to include the trailing \n — block decorations must cover complete lines
        const to = Math.min(node.to + 1, state.doc.length)
        if (!previewOnly && sel.from < to && sel.to >= node.from) return

        builder.add(
          node.from,
          to,
          Decoration.replace({ widget: new HRWidget(), block: true }),
        )
        return
      }
    },
  })

  return builder.finish()
}

function createBlockPreviewField(previewOnly: boolean) {
  return StateField.define<DecorationSet>({
    create(state) {
      return buildBlockDecos(state, previewOnly)
    },
    update(decos, tr) {
      const selMoved =
        tr.state.selection.main.head !== tr.startState.selection.main.head
      if (tr.docChanged || (!previewOnly && selMoved))
        return buildBlockDecos(tr.state, previewOnly)
      return decos.map(tr.changes)
    },
    provide: (f) => EditorView.decorations.from(f),
  })
}

// ── ViewPlugin: inline decorations (bold / italic / code / wikilink) ─────────

function buildInlineDecos(
  view: EditorView,
  resolveLink: ResolveLink,
  previewOnly = false,
): DecorationSet {
  // Inline syntax nodes can nest. For example, StrongEmphasis contributes its
  // closing mark before traversal reaches a WikiLink inside it. RangeSetBuilder
  // requires additions to already be sorted and would crash the ViewPlugin in
  // that case, disabling all live-preview decorations. Collect first and let
  // Decoration.set sort the ranges after traversal.
  const ranges: Range<Decoration>[] = []
  const hiddenJournalPrefixes = new Map<number, number>()
  const indentedLines = new Set<number>()
  const builder = {
    add(from: number, to: number, decoration: Decoration): void {
      ranges.push(decoration.range(from, to))
    },
  }
  const { state } = view
  const sel = state.selection.main

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter(node) {
        if (node.name === 'Blockquote' && parseCalloutHeader(state.doc.lineAt(node.from).text)) return false
        const selOverlaps =
          !previewOnly && sel.from <= node.to && sel.to >= node.from
        switch (node.name) {
          case 'FencedCode':
          case 'CodeBlock':
            return false // skip — content handled by blockPreviewField; embedded language nodes can break ordering

          case 'QuoteMark': {
            // Use line-level check: cursor anywhere on the blockquote line reveals >
            const line = state.doc.lineAt(node.from)
            if (
              !previewOnly &&
              sel.from <= line.to &&
              sel.to >= line.from
            ) return
            builder.add(node.from, node.to, hide)
            break
          }

          case 'ListMark': {
            const mark = state.doc.sliceString(node.from, node.to)
            const line = state.doc.lineAt(node.to)
            const prefix = /^([ \t]*)(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX/<>-]\][ \t]+|(?:[-=~!&][ \t]+)+)?/.exec(line.text)
            if (prefix && !indentedLines.has(line.from)) {
              indentedLines.add(line.from)
              let width = `${countColumn(prefix[0], state.tabSize)}ch`
              const journal = /^[ \t]*[-+*][ \t]+(?:[-=~!&][ \t]+)+/.test(line.text)
              const taskPrefix = /^([ \t]*)([-+*]|\d+[.)])([ \t]+)\[[ xX/<>-]\]([ \t]+)/.exec(line.text)
              if (previewOnly && journal) width = `${countColumn(prefix[1], state.tabSize)}ch`
              else if (taskPrefix) {
                const markerTo = line.from + taskPrefix[0].length - taskPrefix[4].length
                if (previewOnly || sel.from > markerTo || sel.to < node.from) {
                  const before = /^[-+*]$/.test(taskPrefix[2]) ? taskPrefix[1] : taskPrefix[1] + taskPrefix[2] + taskPrefix[3]
                  width = `calc(${countColumn(before + taskPrefix[4], state.tabSize)}ch + 1em + 4px)`
                }
              }
              builder.add(line.from, line.from, Decoration.line({
                class: 'cm-list-wrapped',
                attributes: { style: `padding-left: ${width}; text-indent: calc(-1 * ${width});` },
              }))
            }
            if (previewOnly) {
              const prefix = /^[ \t]*[-+*][ \t]+(?:[-=~!&][ \t]+)+/.exec(line.text)
              if (prefix && node.from < line.from + prefix[0].length) {
                if (!hiddenJournalPrefixes.has(line.from)) {
                  const end = line.from + prefix[0].length
                  hiddenJournalPrefixes.set(line.from, end)
                  const indent = /^[ \t]*/.exec(line.text)![0].length
                  builder.add(line.from + indent, end, hide)
                }
                break
              }
            }
            const rest = state.doc.sliceString(node.to, line.to)
            const task = /^(\s+)\[([ xX/<>-])\]/.exec(rest)
            if (task) {
              const markerFrom = node.to + task[1].length
              const markerTo = markerFrom + 3
              if (!previewOnly && sel.from <= markerTo && sel.to >= node.from) return
              if (mark === '-' || mark === '*' || mark === '+')
                builder.add(node.from, markerFrom, hide)
              builder.add(markerFrom, markerTo, Decoration.replace({
                widget: new CheckboxWidget(task[2], !previewOnly),
              }))
              break
            }
            if (selOverlaps) return
            if (mark !== '-' && mark !== '*' && mark !== '+') break
            builder.add(
              node.from,
              node.to,
              Decoration.replace({ widget: new BulletWidget() }),
            )
            break
          }

          case 'StrongEmphasis':
          case 'Emphasis': {
            if (selOverlaps) return
            const c = node.node.cursor()
            if (!c.firstChild()) return
            do {
              if (c.name === 'EmphasisMark') builder.add(c.from, c.to, hide)
            } while (c.nextSibling())
            break
          }

          case 'ATXHeading1':
          case 'ATXHeading2':
          case 'ATXHeading3':
          case 'ATXHeading4':
          case 'ATXHeading5':
          case 'ATXHeading6': {
            if (selOverlaps) return
            const c = node.node.cursor()
            if (!c.firstChild()) return
            do {
              if (c.name === 'HeaderMark') {
                const end =
                  c.to < node.to &&
                  state.doc.sliceString(c.to, c.to + 1) === ' '
                    ? c.to + 1
                    : c.to
                builder.add(c.from, end, hide)
              }
            } while (c.nextSibling())
            break
          }

          case 'InlineCode': {
            if (selOverlaps) return
            const c = node.node.cursor()
            if (!c.firstChild()) return
            do {
              if (c.name === 'CodeMark') builder.add(c.from, c.to, hide)
            } while (c.nextSibling())
            break
          }

          case 'WikiLink': {
            const c = node.node.cursor()
            if (!c.firstChild()) return false
            const children: { name: string; from: number; to: number }[] = []
            do {
              children.push({ name: c.name, from: c.from, to: c.to })
            } while (c.nextSibling())
            const target = children.find(
              (child) => child.name === 'WikiLinkTarget',
            )
            const alias = children.find(
              (child) => child.name === 'WikiLinkAlias',
            )
            const display = alias ?? target
            // The wiki-link parser intentionally emits an empty target while
            // the user is typing `[[]]` or `[[|Alias]]`. CM6 mark decorations
            // cannot cover an empty range. Keep incomplete links as source
            // text instead of crashing and disabling the whole ViewPlugin.
            if (
              !target ||
              target.from === target.to ||
              !display ||
              display.from === display.to
            ) return false
            const linkMark = Decoration.mark({
              class: wikiLinkClass(
                target ? state.doc.sliceString(target.from, target.to) : '',
                resolveLink,
              ),
            })
            if (selOverlaps) {
              builder.add(node.from, node.to, linkMark)
              return false
            }
            const hasAlias = children.some((ch) => ch.name === 'WikiLinkAlias')
            for (const ch of children) {
              if (ch.name === 'WikiLinkMark') {
                builder.add(ch.from, ch.to, hide)
              } else if (ch.name === 'WikiLinkTarget') {
                if (!hasAlias) builder.add(ch.from, ch.to, linkMark)
                else builder.add(ch.from, ch.to, hide)
              } else if (ch.name === 'WikiLinkAlias') {
                builder.add(ch.from, ch.to, linkMark)
              }
            }
            return false
          }

          case 'Autolink': {
            if (selOverlaps) return false
            const text = state.doc.sliceString(node.from, node.to)
            if (text.startsWith('<') && text.endsWith('>')) {
              builder.add(node.from, node.from + 1, hide)
              builder.add(node.from + 1, node.to - 1, mdLinkMark)
              builder.add(node.to - 1, node.to, hide)
            } else {
              builder.add(node.from, node.to, mdLinkMark)
            }
            return false
          }

          case 'Link':
          case 'Image': {
            if (selOverlaps) return
            const c = node.node.cursor()
            let urlFrom = -1
            if (c.firstChild()) {
              do {
                if (c.name === 'URL') {
                  urlFrom = c.from
                  break
                }
              } while (c.nextSibling())
            }
            if (urlFrom < 0) return false
            const prefixLen = node.name === 'Image' ? 2 : 1 // `![` vs `[`
            const labelStart = node.from + prefixLen
            const labelEnd = urlFrom - 2 // position of `](`
            builder.add(node.from, labelStart, hide)
            if (labelEnd > labelStart)
              builder.add(labelStart, labelEnd, mdLinkMark)
            builder.add(labelEnd, node.to, hide)
            return false
          }
        }
      },
    })
  }

  return Decoration.set(ranges, true)
}

function createInlinePreviewPlugin(
  resolveLink: ResolveLink,
  previewOnly: boolean,
) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      constructor(view: EditorView) {
        this.decorations = buildInlineDecos(
          view,
          resolveLink,
          previewOnly,
        )
      }
      update(update: ViewUpdate) {
        const metadataChanged = update.transactions.some((transaction) =>
          transaction.effects.some((effect) =>
            effect.is(refreshEmbedPreviews),
          ),
        )
        if (
          update.docChanged ||
          (!previewOnly && update.selectionSet) ||
          update.viewportChanged ||
          metadataChanged
        ) {
          this.decorations = buildInlineDecos(
            update.view,
            resolveLink,
            previewOnly,
          )
        }
      }
    },
    { decorations: (value) => value.decorations },
  )
}

function createWikiLinkNavigation(
  resolveLink: ResolveLink,
  openLink: OpenLink,
) {
  return EditorView.domEventHandlers({
    click(event, view) {
      if (event.button !== 0) return false
      const target = event.target as Element | null
      const linkEl = target?.closest?.('.cm-wikilink')
      if (!linkEl) return false
      const position =
        view.posAtCoords({ x: event.clientX, y: event.clientY }) ??
        view.posAtDOM(linkEl)
      const rawTarget = wikiLinkTargetAt(view.state, position)
      if (!rawTarget) return false
      const path = resolvedWikiLinkPath(rawTarget, resolveLink)
      if (!path) return false

      event.preventDefault()
      event.stopPropagation()
      void openLink(path)
      return true
    },
  })
}

// ── Public export ────────────────────────────────────────────────────────────

export function createLivePreviewExtension(
  resolveLink: ResolveLink,
  openLink: OpenLink,
  options: { previewOnly?: boolean } = {},
) {
  const previewOnly = options.previewOnly === true
  return [
    webLinkExtension,
    mathPreviewExtension(previewOnly),
    calloutPreviewExtension(previewOnly),
    listsField,
    createInlinePreviewPlugin(resolveLink, previewOnly),
    createWikiLinkNavigation(resolveLink, openLink),
    createBlockPreviewField(previewOnly),
    createTableEditorExtension(previewOnly),
    bujoHighlight,
  ]
}
