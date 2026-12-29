import { indentLess, indentMore, redo, undo } from '@codemirror/commands'
import { syntaxTree } from '@codemirror/language'
import { EditorSelection, type ChangeSpec, type EditorState, type SelectionRange } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import { wrapCallout } from '../../lib/cm6/callout.ts'
import { readColorPrefix, type COLOR_CHOICES } from '../../lib/cm6/colorPrefix.ts'
import { detectFrontmatter, frontmatterStateField } from '../../lib/cm6/frontmatterState.ts'
import { markdownSyntaxExtension } from '../../lib/cm6/parseMetadataMarkdown.ts'
import { linePrefixChange } from '../core/editor/cm6/lineFormat.ts'

const prefixes = {
  paragraph: '',
  'heading-1': '# ', 'heading-2': '## ', 'heading-3': '### ',
  'heading-4': '#### ', 'heading-5': '##### ', 'heading-6': '###### ',
  quote: '> ', 'bullet-list': '- ', 'ordered-list': '1. ', 'task-list': '- [ ] ',
}
type Block = keyof typeof prefixes
const markers = { bold: '**', italic: '*', strikethrough: '~~', highlight: '==', 'inline-code': '`' }
type Inline = keyof typeof markers
const inlineNodes: Record<string, Inline> = {
  StrongEmphasis: 'bold', Emphasis: 'italic', Strikethrough: 'strikethrough',
  Highlight: 'highlight', InlineCode: 'inline-code',
}

export type HighlightColor = typeof COLOR_CHOICES[number]['emoji'] | '' | 'clear'
type FormattingAction = Inline | Block | 'clear-formatting'
  | 'callout' | 'wikilink' | 'link' | 'embed' | 'code-block' | 'math' | 'table' | 'divider'
export type ToolbarAction = FormattingAction | 'undo' | 'redo' | 'indent' | 'outdent'

function blockType(text: string): Block {
  const { from, to } = linePrefixChange(text, '')
  const marker = text.slice(from, to).trimEnd()
  if (!marker) return 'paragraph'
  if (marker.startsWith('#')) return ('heading-' + marker.length) as Block
  if (marker === '>') return 'quote'
  if (marker.endsWith(']')) return 'task-list'
  return /^\d/.test(marker) ? 'ordered-list' : 'bullet-list'
}

interface Span {
  kind: Inline | 'link' | 'wikilink'
  from: number
  start: number
  end: number
  to: number
}

// Use the editor's parsed delimiters, including nested emphasis. Standalone
// states and unparsed document tails only need the affected lines parsed.
function spans(state: EditorState, range: SelectionRange, clear = false): Span[] {
  let tree = syntaxTree(state)
  let offset = 0
  if (tree.length < range.to || tree.type.isAnonymous) {
    offset = state.doc.lineAt(range.from).from
    tree = markdownSyntaxExtension.language.parser.parse(state.sliceDoc(offset, state.doc.lineAt(range.to).to))
  }
  const result: Span[] = []
  const middle = Math.floor((range.from + range.to) / 2)
  tree.iterate({
    from: (clear ? range.from : middle) - offset,
    to: (clear ? range.to : middle) - offset,
    enter(ref) {
      const from = ref.from + offset, to = ref.to + offset
      const surrounds = range.empty
        ? from < range.from && range.to < to
        : from <= range.from && range.to <= to
      // In ***text*** the strong node is one character inside the emphasis.
      const nested = ref.name === 'StrongEmphasis' && range.from === from - 1 && range.to === to + 1
        && ref.node.parent?.name === 'Emphasis'
      if (!surrounds && !nested && !(clear && range.from <= from && to <= range.to)) return
      const kind = inlineNodes[ref.name]
      if (kind) {
        const open = ref.node.firstChild, close = ref.node.lastChild
        if (!open || !close || open.from === close.from) return
        let start = open.to + offset
        const end = close.from + offset
        if (kind === 'bold' || kind === 'highlight') {
          start += readColorPrefix(state.sliceDoc(start, Math.min(start + 3, end)))?.length ?? 0
        }
        result.push({ kind, from, start, end, to })
      } else if (clear && ref.name === 'WikiLink') {
        const alias = ref.node.getChild('WikiLinkAlias')
        const label = alias && alias.to > alias.from ? alias : ref.node.getChild('WikiLinkTarget')
        if (label) result.push({ kind: 'wikilink', from, start: label.from + offset, end: label.to + offset, to })
      } else if (clear && ref.name === 'Link') {
        const marks = ref.node.getChildren('LinkMark')
        if (marks.length >= 4) result.push({ kind: 'link', from, start: from + 1, end: marks[1].from + offset, to })
      }
    },
  })
  // An empty pair inserted at a caret isn't Markdown until someone types.
  if (range.empty && !result.length) {
    const before = state.sliceDoc(Math.max(0, middle - 5), middle)
    const after = state.sliceDoc(middle, Math.min(state.doc.length, middle + 3))
    if (before.endsWith('***') && after.startsWith('***')) {
      return [
        { kind: 'italic', from: middle - 3, start: middle - 2, end: middle + 2, to: middle + 3 },
        { kind: 'bold', from: middle - 2, start: middle, end: middle, to: middle + 2 },
      ]
    }
    for (const kind of Object.keys(markers) as Inline[]) {
      const marker = markers[kind]
      if (!after.startsWith(marker)) continue
      const color = kind === 'highlight' || kind === 'bold' ? readColorPrefix(before.slice(-2)) : null
      const opening = marker + (color ? before.slice(-color.length) : '')
      if (!before.endsWith(opening)) continue
      result.push({ kind, from: middle - opening.length, start: middle, end: middle, to: middle + marker.length })
      break
    }
  }
  return result
}

export function activeFormats(state: EditorState): Set<ToolbarAction> {
  const range = state.selection.main
  const head = range.head === range.from ? range.from : range.head - 1
  const frontmatter = state.field(frontmatterStateField, false)
  const yaml = frontmatter ? frontmatter.range : detectFrontmatter(state)
  if (yaml && head < yaml.blockTo) return new Set()

  const line = state.doc.lineAt(head)
  // Lezer excludes leading whitespace from the first line of an indented CodeBlock.
  const pos = Math.max(head, line.to - line.text.trimStart().length)
  let node: SyntaxNode | null = syntaxTree(state).resolve(pos, pos === line.to ? -1 : 1)
  while (node) {
    if (node.name === 'FencedCode' || node.name === 'CodeBlock') return new Set()
    node = node.parent
  }
  const active = new Set<ToolbarAction>([blockType(line.text)])
  for (const span of spans(state, range)) active.add(span.kind)
  return active
}

function unwrap({ from, start, end, to }: Span): ChangeSpec {
  return [{ from, to: start }, { from: end, to }]
}

function insertion(state: EditorState, range: SelectionRange, action: FormattingAction, color?: HighlightColor) {
  const { from, to } = range
  const text = state.sliceDoc(from, to)
  function replace(insert: string, start: number, end = start) {
    return {
      changes: { from, to, insert },
      range: range.anchor > range.head
        ? EditorSelection.range(from + end, from + start)
        : EditorSelection.range(from + start, from + end),
    }
  }
  function wrap(open: string, close = open, start = from, end = to) {
    return {
      changes: [{ from: start, insert: open }, { from: end, insert: close }],
      range: range.anchor > range.head
        ? EditorSelection.range(end + open.length, start + open.length)
        : EditorSelection.range(start + open.length, end + open.length),
    }
  }

  if (action in markers) {
    const marker = markers[action as Inline]
    const open = marker + (color ?? '')
    if (action === 'inline-code' || !text.trim()) return wrap(open, marker)
    // Markdown emphasis delimiters must touch non-whitespace text.
    return wrap(open, marker, to - text.trimStart().length, from + text.trimEnd().length)
  }
  if (action === 'wikilink' || action === 'embed') return wrap(action === 'embed' ? '![[' : '[[', ']]')
  if (action === 'link') {
    if (/^https?:\/\/\S+$/i.test(text)) return replace('[](' + text + ')', 1)
    return text ? replace('[' + text + '](url)', text.length + 3, text.length + 6) : replace('[](url)', 1)
  }
  if (action === 'math' && !text.includes('\n')) return wrap('$')

  const line = state.doc.lineAt(to)
  if (action === 'divider') {
    // A rule directly below a paragraph would underline a Setext heading.
    const before = state.sliceDoc(line.from, to)
    let gap = ''
    if (before.trim()) gap = '\n\n'
    else if (/\t| {4}/.test(before) || (line.number > 1 && state.doc.line(line.number - 1).text.trim())) gap = '\n'
    const insert = gap + '---\n'
    return { changes: { from: to, insert }, range: EditorSelection.cursor(to + insert.length) }
  }
  const trailing = to < line.to ? '\n' : ''
  if (action === 'table') {
    const insert = (to > line.from ? '\n' : '') + '| 列 1 | 列 2 |\n| --- | --- |\n|  |  |'
    return { changes: { from: to, insert: insert + trailing }, range: EditorSelection.cursor(to + insert.length) }
  }
  const leading = from > state.doc.lineAt(from).from ? '\n' : ''
  if (action === 'callout') {
    const content = leading + wrapCallout(text)
    return replace(content + trailing, leading.length + '> [!note]\n> '.length, content.length)
  }
  const fence = action === 'math' ? '$$' : '```'
  return wrap(leading + fence + '\n', (text.endsWith('\n') ? '' : '\n') + fence + trailing)
}

export function toolbarChanges(state: EditorState, action: FormattingAction, color?: HighlightColor) {
  const lines = new Set<number>()
  const recolored = new Set<number>()
  return state.changeByRange(range => {
    const changes: ChangeSpec[] = []
    if (action in prefixes) {
      const first = state.doc.lineAt(range.from).number
      const last = state.doc.lineAt(Math.max(range.from, range.to - 1)).number
      for (let n = first; n <= last; n++) {
        if (lines.has(n)) continue
        lines.add(n)
        const line = state.doc.line(n)
        const prefix = blockType(line.text) === action ? '' : prefixes[action as Block]
        const { from, to, insert } = linePrefixChange(line.text, prefix)
        changes.push({ from: line.from + from, to: line.from + to, insert })
      }
    } else if (action === 'clear-formatting') {
      changes.push(...spans(state, range, true).map(unwrap))
      if (range.empty) {
        const line = state.doc.lineAt(range.head)
        const { from, to } = linePrefixChange(line.text, '')
        if (to > from) changes.push({ from: line.from + from, to: line.from + to })
      }
    } else if (action in markers) {
      const span = spans(state, range).find(item => item.kind === action)
      if (!span) return color === 'clear' ? { range } : insertion(state, range, action, color)
      if (color === undefined || color === 'clear') changes.push(unwrap(span))
      else if (!recolored.has(span.from)) {
        recolored.add(span.from)
        changes.push({ from: span.from + 2, to: span.start, insert: color })
      }
    } else {
      return insertion(state, range, action)
    }
    const set = state.changes(changes)
    return { changes: set, range: range.map(set, 1) }
  })
}

export function runToolbarAction(view: EditorView, action: ToolbarAction, color?: HighlightColor): void {
  if (view.state.readOnly) return
  switch (action) {
    case 'undo': undo(view); break
    case 'redo': redo(view); break
    case 'indent': indentMore(view); break
    case 'outdent': indentLess(view); break
    default: {
      const spec = toolbarChanges(view.state, action, color)
      if (!spec.changes.empty) view.dispatch({ ...spec, userEvent: 'toolbar' })
    }
  }
  view.focus()
}
