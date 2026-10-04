import { parser, GFM } from '@lezer/markdown'
import { wikiLinkParser, wikiEmbedParser } from '../../../../lib/cm6/wikiLinkParser.ts'

const markdown = parser.configure([GFM, wikiLinkParser, wikiEmbedParser])

export function markdownPlainText(source: string): string {
  const removed = new Uint8Array(source.length)
  const code: Array<[number, number]> = []
  const remove = (from: number, to: number) => removed.fill(1, from, to)
  const frontmatter = /^(?:\uFEFF)?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)(?:\r?\n)*/.exec(source)
  if (frontmatter) remove(0, frontmatter[0].length)
  markdown.parse(source).iterate({ enter(node) {
    const name = node.name
    if (['InlineCode', 'FencedCode', 'CodeBlock'].includes(name)) {
      code.push([node.from, node.to])
      for (let child = node.node.firstChild; child; child = child.nextSibling)
        if (child.name === 'CodeMark' || child.name === 'CodeInfo') remove(child.from, child.to)
      return false
    }
    if (name === 'WikiLink' || name === 'WikiEmbed') {
      const text = source.slice(node.from, node.to).replace(/^!?\[\[/, '').replace(/\]\]$/, '')
      const alias = text.lastIndexOf('|')
      const start = node.from + (source[node.from] === '!' ? 3 : 2)
      remove(node.from, start + (alias >= 0 ? alias + 1 : 0))
      remove(node.to - 2, node.to)
      return false
    }
    if (['EmphasisMark', 'StrikethroughMark', 'HeaderMark', 'QuoteMark', 'ListMark', 'TaskMarker', 'LinkMark', 'LinkTitle', 'HorizontalRule'].includes(name)) {
      remove(node.from, node.to)
      if (['HeaderMark', 'QuoteMark', 'ListMark', 'TaskMarker'].includes(name)) {
        let end = node.to
        while (source[end] === ' ' || source[end] === '\t') end++
        remove(node.to, end)
      }
    }
    if (name === 'URL' && ['Link', 'Image'].includes(node.node.parent?.name ?? '')) remove(node.from, node.to)
    if (name === 'Escape') remove(node.from, node.from + 1)
  } })
  for (const match of source.matchAll(/==([^=\n]+)==/g)) {
    const from = match.index!
    if (!code.some(([start, end]) => from >= start && from < end)) {
      remove(from, from + 2); remove(from + match[0].length - 2, from + match[0].length)
    }
  }
  for (const match of source.matchAll(/^[ \t]*[-+*][ \t]+(\[[ xX/<>-]\][ \t]*)/gm)) {
    const from = match.index!
    if (!code.some(([start, end]) => from >= start && from < end))
      remove(from + match[0].length - match[1].length, from + match[0].length)
  }
  for (const match of source.matchAll(/^[ \t]*[-+*][ \t]+(?:[-=~!&][ \t]+)+/gm)) {
    const from = match.index!
    if (!code.some(([start, end]) => from < end && from + match[0].length > start))
      remove(from, from + match[0].length)
  }
  return source.split('').filter((_, index) => !removed[index]).join('')
}
