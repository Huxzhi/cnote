/**
 * CM6 editor assembled from cnote's own editor extensions.
 *
 * Preview mode is read-only; edit mode enables history, keymaps and the same
 * live-preview extensions with cursor-revealed syntax. The Host supplies a
 * synchronous link resolver built from the file's indexed outgoing links.
 */
// @ts-nocheck
import * as React from 'react'
import { syntaxHighlighting } from '@codemirror/language'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { EditorState } from '@codemirror/state'
import { drawSelection, EditorView, keymap } from '@codemirror/view'
import { editorMarkdownSyntaxExtension } from '../../../../src/lib/cm6/parseMarkdown.ts'
import { coloredEmphasisExtension } from '../../../../src/plugins/core/editor/cm6/coloredEmphasis.ts'
import { darkHighlightStyle, darkTheme } from '../../../../src/plugins/core/editor/cm6/cmTheme.ts'
import { hideFrontmatterExtension } from '../../../../src/plugins/core/editor/cm6/hideFrontmatterExtension.ts'
import { createLivePreviewExtension } from '../../../../src/plugins/core/editor/cm6/livePreviewExtension.ts'
import { previewCopyFactory, previewCopyHandler } from '../../../../src/plugins/core/editor/cm6/previewCopy.ts'
import { textHighlightExtension } from '../../../../src/plugins/core/editor/cm6/textHighlight.ts'
import { editorCss } from './generated/styles.ts'

const STYLE_ID = 'dsh-cnote-cm6'

interface PreviewFile {
  path: string
  outgoing: ReadonlyArray<{
    targetRaw: string
    targetPath: string | null
    external: boolean
  }>
}

interface EditorOptions {
  file: PreviewFile
  editable: boolean
  onChange?(value: string): void
  onSave?(value: string): void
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

function createResolver(file: PreviewFile) {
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

function buildExtensions(options: EditorOptions) {
  const editable = options.editable
  const highlightHost = {
    isTextHighlightEnabled: () => true,
    on: () => () => {},
  }
  return [
    EditorState.readOnly.of(!editable),
    EditorView.editable.of(editable),
    EditorView.editorAttributes.of({
      class: editable ? 'cnote-cm-editor cnote-cm-editor--editing' : 'cnote-cm-editor',
    }),
    editorMarkdownSyntaxExtension,
    ...(editable ? [] : [hideFrontmatterExtension]),
    textHighlightExtension(highlightHost as never, !editable),
    coloredEmphasisExtension(!editable),
    syntaxHighlighting(darkHighlightStyle),
    darkTheme,
    createLivePreviewExtension(
      options.resolveLink as never,
      options.openLink,
      { previewOnly: !editable },
    ),
    previewCopyFactory.of(() => buildExtensions(options)),
    previewCopyHandler,
    EditorView.lineWrapping,
    ...(editable
      ? [
          history(),
          drawSelection(),
          keymap.of([
            {
              key: 'Mod-s',
              run: (view) => {
                options.onSave?.(view.state.doc.toString())
                return true
              },
            },
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) options.onChange?.(update.state.doc.toString())
          }),
        ]
      : []),
  ]
}

function injectStyles(): void {
  if (document.getElementById(STYLE_ID) !== null) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = editorCss
  document.head.append(style)
}

export function CM6Editor({
  content,
  file,
  editable = false,
  visible = true,
  onChange,
  onSave,
  onOpen,
}: {
  content: string
  file: PreviewFile
  editable?: boolean
  visible?: boolean
  onChange?(value: string): void
  onSave?(value: string): void
  onOpen(path: string): void
}) {
  const hostRef = React.useRef(null)
  const viewRef = React.useRef(null)
  const changeRef = React.useRef(onChange)
  const saveRef = React.useRef(onSave)
  const openRef = React.useRef(onOpen)
  changeRef.current = onChange
  saveRef.current = onSave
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
        editable,
        resolveLink,
        onChange: (value) => changeRef.current?.(value),
        onSave: (value) => saveRef.current?.(value),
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
    // The view is created from the current content and then owns its document;
    // parent state changes caused by typing must not be dispatched back into it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.path, file.outgoing, editable])

  React.useEffect(() => {
    if (!visible) return
    viewRef.current?.requestMeasure()
  }, [visible])

  return React.createElement('div', {
    ref: hostRef,
    className: 'cnote-cm-editor-host',
    'data-vault-path': file.path,
  })
}

export const CM6Preview = CM6Editor
