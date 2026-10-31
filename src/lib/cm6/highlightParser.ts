import type { MarkdownConfig } from '@lezer/markdown'

const highlightColors = {
  '🔴': 'red', '🟠': 'orange', '🟡': 'yellow',
  '🟢': 'green', '🔵': 'blue', '🟣': 'purple',
} as const

/** Read only a color emoji immediately after the opening == (UTF-16 offsets). */
export function highlightColorPrefix(content: string): { color: typeof highlightColors[keyof typeof highlightColors]; length: number } | null {
  const emoji = content.slice(0, 2)
  if (!Object.hasOwn(highlightColors, emoji)) return null
  return { color: highlightColors[emoji as keyof typeof highlightColors], length: content[2] === '\uFE0F' ? 3 : 2 }
}

const delimiter = { resolve: 'Highlight', mark: 'HighlightMark' }
export const highlightParser: MarkdownConfig = {
  defineNodes: ['Highlight', 'HighlightMark'],
  parseInline: [{ name: 'Highlight', after: 'Emphasis', parse(cx, next, pos) {
    if (next !== 61 || cx.char(pos + 1) !== 61 || cx.char(pos - 1) === 61 || cx.char(pos + 2) === 61) return -1
    const before = cx.slice(pos - 1, pos), after = cx.slice(pos + 2, pos + 3)
    return cx.addDelimiter(delimiter, pos, pos + 2, !/\s|^$/.test(after), !/\s|^$/.test(before))
  } }],
}
