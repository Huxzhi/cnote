import type { MarkdownConfig } from '@lezer/markdown'

export const mathParser: MarkdownConfig = {
  defineNodes: ['MathInline', 'MathBlock', 'MathUnclosed'],
  parseInline: [{
    name: 'MathInline', before: 'Emphasis',
    parse(cx, next, pos) {
      if (next !== 36 || cx.char(pos - 1) === 36 || cx.char(pos + 1) === 36 || /\s/.test(cx.slice(pos + 1, pos + 2))) return -1
      for (let end = pos + 1; end < cx.end; end++) {
        if (cx.char(end) === 10) return -1
        if (cx.char(end) === 92) { end++; continue }
        if (cx.char(end) === 36) {
          if (end === pos + 1 || /\s/.test(cx.slice(end - 1, end)) || /\d/.test(cx.slice(end + 1, end + 2))) return -1
          return cx.addElement(cx.elt('MathInline', pos, end + 1))
        }
      }
      return -1
    },
  }],
  parseBlock: [{
    name: 'MathBlock', before: 'FencedCode',
    endLeaf: (_cx, line) => line.text.slice(line.pos).startsWith('$$'),
    parse(cx, line) {
      const opening = line.text.slice(line.pos)
      if (!opening.startsWith('$$')) return false
      const from = cx.lineStart + line.pos
      const single = opening.length > 4 && opening.trimEnd().endsWith('$$')
      if (single) {
        cx.addElement(cx.elt('MathBlock', from, cx.lineStart + line.text.trimEnd().length))
        cx.nextLine()
        return true
      }
      if (opening.trim() !== '$$') return false
      let to = cx.lineStart + line.text.length
      let closed = false
      while (cx.nextLine()) {
        to = cx.lineStart + line.text.length
        if (line.text.trim() === '$$') { closed = true; cx.nextLine(); break }
      }
      cx.addElement(cx.elt(closed ? 'MathBlock' : 'MathUnclosed', from, to))
      return true
    },
  }],
}
