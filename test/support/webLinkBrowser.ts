import { EditorView } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { editorMarkdownSyntaxExtension } from '../../src/lib/cm6/parseMarkdown.ts'
import { createLivePreviewExtension } from '../../src/plugins/core/editor/cm6/livePreviewExtension.ts'

export function mountWebLinkEditor(parent: HTMLElement, doc: string, previewOnly: boolean): EditorView {
  return new EditorView({
    doc, parent,
    extensions: [
      editorMarkdownSyntaxExtension,
      EditorState.readOnly.of(previewOnly),
      EditorView.editable.of(!previewOnly),
      createLivePreviewExtension(() => ({ kind: 'missing' }), () => {}, { previewOnly }),
    ],
  })
}
