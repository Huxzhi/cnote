import { acceptCompletion, selectedCompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { COLOR_CHOICES } from '../../../../lib/cm6/colorPrefix.ts'
import { detectFrontmatter } from '../../../../lib/cm6/frontmatterState.ts'

export function colorCompletionTarget(state: EditorState, pos: number) {
  if (state.readOnly || !state.selection.main.empty || pos < 2) return null
  const from = pos - 2, marker = state.sliceDoc(from, pos)
  if (marker !== '==' && marker !== '**') return null
  if (from > 0 && state.sliceDoc(from - 1, from) === marker[0]) return null
  let escapes = 0
  for (let i = from - 1; i >= 0 && state.sliceDoc(i, i + 1) === '\\'; i--) escapes++
  if (escapes % 2) return null
  const fm = detectFrontmatter(state)
  if (fm && from < fm.blockTo) return null
  let hasClosing = state.sliceDoc(pos, pos + 2) === marker
  for (let node = syntaxTree(state).resolveInner(from, 1); node; node = node.parent!) {
    if (/^(FencedCode|CodeBlock|InlineCode|HTMLBlock|HTMLTag|WikiLink|WikiEmbed|URL|.*Math.*)$/.test(node.name)) return null
    if (node.name === 'Highlight' || node.name === 'StrongEmphasis') {
      if (node.lastChild?.from === from) return null // Closing delimiter, not an opening.
      if (node.firstChild?.from === from && node.lastChild && node.lastChild.from >= pos) hasClosing = true
    }
  }
  return { from, marker, hasClosing }
}

export function colorCompletionSource(ctx: CompletionContext, highlightEnabled = true): CompletionResult | null {
  const target = colorCompletionTarget(ctx.state, ctx.pos)
  if (!target || (target.marker === '==' && !highlightEnabled)) return null
  return {
    from: ctx.pos,
    filter: false,
    options: COLOR_CHOICES.map(({ emoji, name }) => ({
      label: `${emoji} ${name}`,
      detail: target.marker === '==' ? '背景高亮' : '加粗字体颜色',
      type: 'color',
      apply(view, _completion, from, to) {
        const current = colorCompletionTarget(view.state, from)
        if (!current || from !== to) return
        const insert = emoji + (current.hasClosing ? '' : current.marker)
        view.dispatch({
          changes: { from, to, insert },
          selection: { anchor: from + emoji.length },
          userEvent: 'input.complete',
        })
      },
    })),
    // Typing body text dismisses the color menu without inserting a color.
    update(_result, from, to, context) {
      return from === to ? colorCompletionSource(context, highlightEnabled) : null
    },
  }
}

/** Run before Markdown's Enter continuation, but leave other menus unchanged. */
export function acceptColorCompletion(view: EditorView): boolean {
  return selectedCompletion(view.state)?.type === 'color' && acceptCompletion(view)
}
