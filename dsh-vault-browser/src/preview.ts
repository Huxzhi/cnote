/**
 * Read-only CM6 preview assembled from cnote's own editor extensions.
 *
 * The Host browser client cannot import cnote's App/MetadataCache, so the
 * renderer supplies a synchronous link resolver built from the file's indexed
 * outgoing links and reuses the shared CM6 syntax, live-preview, callout,
 * math, table and highlighting extensions verbatim.
 */
// @ts-nocheck
import * as React from 'react'
import { syntaxHighlighting } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { editorMarkdownSyntaxExtension } from '../../src/lib/cm6/parseMarkdown.ts'
import { coloredEmphasisExtension } from '../../src/plugins/core/editor/cm6/coloredEmphasis.ts'
import { darkHighlightStyle, darkTheme } from '../../src/plugins/core/editor/cm6/cmTheme.ts'
import { hideFrontmatterExtension } from '../../src/plugins/core/editor/cm6/hideFrontmatterExtension.ts'
import { createLivePreviewExtension } from '../../src/plugins/core/editor/cm6/livePreviewExtension.ts'
import { previewCopyFactory, previewCopyHandler } from '../../src/plugins/core/editor/cm6/previewCopy.ts'
import { textHighlightExtension } from '../../src/plugins/core/editor/cm6/textHighlight.ts'
import { editorCss } from './generated/styles.ts'

const STYLE_ID = 'dsh-vault-browser-cm6'

interface PreviewOptions {
  file: {
    path: string
    outgoing: ReadonlyArray<{
      targetRaw: string
      targetPath: string | null
      external: boolean
    }>
  }
  resolveLink(target: string): unknown
  openLink(path: string): void
}

function normalizeTarget(raw: string): string {
  let value = raw.trim()
  try {
    value = decodeURIComponent(value)
  } catch {
    // Keep the original text when it is not valid percent-encoding.
  }
  value = value.replaceAll('\\', '/').split('#')[0].trim()
  const query = value.indexOf('?')
  if (query >= 0) value = value.slice(0, query)
  if (value.startsWith('/')) value = value.slice(1)
  while (value.startsWith('./')) value = value.slice(2)
  return value.toLowerCase()
}

function createResolver(file: PreviewOptions['file']) {
  const byTarget = new Map<string, string>()
  for (const link of file.outgoing) {
    if (!link.external && link.targetPath !== null) {
      byTarget.set(normalizeTarget(link.targetRaw), link.targetPath)
    }
  }
  return (target: string) => {
    const key = normalizeTarget(target)
    if (key === '') {
      return file.path === ''
        ? { kind: 'missing' }
        : { kind: 'resolved', path: file.path, via: 'exact', anchor: null }
    }
    const path = byTarget.get(key)
    return path === undefined
      ? { kind: 'missing' }
      : { kind: 'resolved', path, via: 'exact', anchor: null }
  }
}

function buildExtensions(options: {
  file: PreviewOptions['file']
  resolveLink(target: string): unknown
  openLink(path: string): void
}) {
  const highlightHost = {
    isTextHighlightEnabled: () => true,
    on: () => () => {},
  }
  return [
    EditorState.readOnly.of(true),
    EditorView.editable.of(false),
    EditorView.editorAttributes.of({ class: 'vault-cm-editor' }),
    editorMarkdownSyntaxExtension,
    hideFrontmatterExtension,
    textHighlightExtension(highlightHost as never, true),
    coloredEmphasisExtension(true),
    syntaxHighlighting(darkHighlightStyle),
    darkTheme,
    createLivePreviewExtension(
      options.resolveLink as never,
      options.openLink,
      { previewOnly: true },
    ),
    previewCopyFactory.of(() => buildExtensions(options)),
    previewCopyHandler,
    EditorView.lineWrapping,
  ]
}

function injectStyles(): void {
  if (document.getElementById(STYLE_ID) !== null) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = editorCss
  document.head.append(style)
}

export function CM6Preview({ content, file, onOpen }: {
  content: string
  file: PreviewOptions['file']
  onOpen(path: string): void
}) {
  const hostRef = React.useRef(null)
  const viewRef = React.useRef(null)
  const openRef = React.useRef(onOpen)
  openRef.current = onOpen

  React.useEffect(() => {
    injectStyles()
  }, [])

  React.useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const resolveLink = createResolver(file)
    const state = EditorState.create({
      doc: content,
      extensions: buildExtensions({
        file,
        resolveLink,
        openLink: (path) => openRef.current(path),
      }),
    })
    const view = new EditorView({ state, parent: host })
    viewRef.current = view
    return () => {
      view.destroy()
      viewRef.current = null
      host.replaceChildren()
    }
    // Recreate for a different file or link set; same-file content updates
    // are dispatched below so the viewport stays put.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.path, file.outgoing])

  React.useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (current === content) return
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: content },
    })
  }, [content])

  return React.createElement('div', {
    ref: hostRef,
    className: 'vault-cm-preview',
    'data-vault-path': file.path,
  })
}
