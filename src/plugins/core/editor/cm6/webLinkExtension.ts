import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { detectFrontmatter } from '../../../../lib/cm6/frontmatterState.ts'

export interface WebLinkRange {
  from: number
  to: number
  href: string
}

/** Only explicit web destinations are navigable; never execute arbitrary URI schemes. */
export function webLinkHref(value: string): string | null {
  let target = value.trim()
  if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1)
  target = target.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~])/g, '$1')
  if (/^www\./i.test(target)) target = `https://${target}`
  if (!/^https?:\/\//i.test(target)) return null
  try {
    const url = new URL(target)
    return url.hostname ? url.href : null
  } catch {
    return null
  }
}

export function collectWebLinks(state: EditorState, from = 0, to = state.doc.length): WebLinkRange[] {
  const links: WebLinkRange[] = []
  const frontmatter = detectFrontmatter(state)
  syntaxTree(state).iterate({
    from, to,
    enter(node) {
      if (frontmatter && node.from < frontmatter.blockTo && node.name !== 'Document') return false
      if (['FencedCode', 'CodeBlock', 'InlineCode', 'HTMLBlock', 'HTMLTag', 'Image', 'WikiLink', 'WikiEmbed', 'LinkReference'].includes(node.name))
        return false
      if (node.name !== 'Link' && node.name !== 'Autolink' && node.name !== 'URL') return
      const destination = node.name === 'Link' ? node.node.getChild('URL') : node.node
      if (destination) {
        const raw = state.doc.sliceString(destination.from, destination.to)
        const text = node.name === 'URL' ? raw.replace(/[。，、；：！？“”‘’]+$/u, '') : raw
        const href = webLinkHref(text)
        if (href) links.push({ from: node.from, to: node.to - (raw.length - text.length), href })
      }
      return false
    },
  })
  return links
}

function decorations(view: EditorView): DecorationSet {
  const links = new Map<number, WebLinkRange>()
  for (const range of view.visibleRanges)
    for (const link of collectWebLinks(view.state, range.from, range.to)) links.set(link.from, link)
  return Decoration.set([...links.values()].map(link => Decoration.mark({
    tagName: 'a',
    class: 'cm-web-link cm-mdlink',
    attributes: { href: link.href, target: '_blank', rel: 'noopener noreferrer', title: `打开网页：${link.href}` },
  }).range(link.from, link.to)), true)
}

export const webLinkExtension = [
  ViewPlugin.fromClass(class {
    decorations: DecorationSet
    constructor(view: EditorView) { this.decorations = decorations(view) }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state))
        this.decorations = decorations(update.view)
    }
  }, { decorations: plugin => plugin.decorations }),
  EditorView.domEventHandlers({
    mousedown(event) {
      if (event.button !== 0 || event.shiftKey) return false
      if (!(event.target as Element | null)?.closest?.('a.cm-web-link')) return false
      // Keep live preview from replacing the clicked label before click fires.
      event.preventDefault()
      return true
    },
    click(event, view) {
      if (event.button !== 0) return false
      const link = (event.target as Element | null)?.closest?.('a.cm-web-link')
      if (!link) return false
      if (event.shiftKey) {
        event.preventDefault()
        return true
      }
      const href = webLinkHref(link.getAttribute('href') ?? '')
      if (!href) return false
      event.preventDefault()
      event.stopPropagation()
      view.dom.ownerDocument.defaultView?.open(href, '_blank', 'noopener,noreferrer')
      return true
    },
  }),
  EditorView.baseTheme({
    '.cm-web-link': { color: 'var(--color-accent)', cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: '2px' },
    '.cm-web-link:hover': { textDecorationThickness: '2px' },
  }),
]
