import type { MarkdownConfig } from '@lezer/markdown'

export { readColorPrefix as highlightColorPrefix } from './colorPrefix.ts'

const delimiter = { resolve: 'Highlight', mark: 'HighlightMark' }
export const highlightParser: MarkdownConfig = {
  defineNodes: ['Highlight', 'HighlightMark'],
  parseInline: [{ name: 'Highlight', after: 'Emphasis', parse(cx, next, pos) {
    if (next !== 61 || cx.char(pos + 1) !== 61 || cx.char(pos - 1) === 61 || cx.char(pos + 2) === 61) return -1
    const before = cx.slice(pos - 1, pos), after = cx.slice(pos + 2, pos + 3)
    return cx.addDelimiter(delimiter, pos, pos + 2, !/\s|^$/.test(after), !/\s|^$/.test(before))
  } }],
}
