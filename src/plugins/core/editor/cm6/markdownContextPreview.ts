import { syntaxHighlighting } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { Decoration, EditorView } from '@codemirror/view'
import type { LinkResolution } from '../../../../metadata/metadataCache.ts'
import type { WikiLinkContext } from '../../../../metadata/types.ts'
import { editorMarkdownSyntaxExtension } from '../../../../lib/cm6/parseMarkdown.ts'
import { darkHighlightStyle, darkTheme } from './cmTheme.ts'
import { createLivePreviewExtension } from './livePreviewExtension.ts'

export interface MarkdownContextPreviewOptions {
  context: WikiLinkContext
  resolveLink(target: string): LinkResolution
  openLink(path: string): void | Promise<void>
  openSource?(): void | Promise<void>
}

/** Mounts a small, read-only CM6 live-preview for a backlink context. */
export function createMarkdownContextPreview(
  parent: HTMLElement,
  options: MarkdownContextPreviewOptions,
): EditorView {
  parent.classList.add('markdown-context-preview')
  const { doc, currentFrom } = contextDocument(options.context)
  const currentLine = Decoration.line({
    class: 'cm-backlink-context-current',
  }).range(currentFrom)

  return new EditorView({
    doc,
    parent,
    extensions: [
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      editorMarkdownSyntaxExtension,
      syntaxHighlighting(darkHighlightStyle),
      darkTheme,
      createLivePreviewExtension(options.resolveLink, options.openLink, {
        previewOnly: true,
      }),
      EditorView.decorations.of(Decoration.set([currentLine])),
      EditorView.domEventHandlers({
        click(event) {
          if (!options.openSource) return false
          const target = event.target
          if (
            target instanceof Element &&
            target.closest('.cm-wikilink, .cm-mdlink')
          ) return false
          void options.openSource()
          return true
        },
      }),
      contextPreviewTheme,
      EditorView.lineWrapping,
    ],
  })
}

export function contextDocument(context: WikiLinkContext): {
  doc: string
  currentFrom: number
} {
  const lines: string[] = []
  if (context.before !== null) lines.push(context.before)
  const currentFrom = lines.length === 0
    ? 0
    : lines.join('\n').length + 1
  lines.push(context.line)
  if (context.after !== null) lines.push(context.after)
  return { doc: lines.join('\n'), currentFrom }
}

const contextPreviewTheme = EditorView.theme({
  '&': {
    minHeight: '0',
    height: 'auto',
    backgroundColor: 'transparent',
    color: 'var(--color-text-muted)',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    minHeight: '0',
    height: 'auto',
    overflow: 'hidden',
  },
  '.cm-content': {
    minHeight: '0',
    width: '100%',
    maxWidth: 'none',
    margin: '0',
    padding: '0',
    fontFamily: 'inherit',
    fontSize: 'inherit',
    lineHeight: '1.5',
    caretColor: 'transparent',
  },
  '.cm-line': {
    minHeight: '1.5em',
    padding: '0 2px',
  },
  '.cm-backlink-context-current': {
    color: 'var(--color-text)',
    fontWeight: '600',
  },
  '.cm-selectionLayer, .cm-cursorLayer': { display: 'none' },
})
