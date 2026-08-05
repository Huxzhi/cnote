import { syntaxHighlighting } from '@codemirror/language'
import { EditorView, basicSetup } from 'codemirror'
import { TextFileView } from '../../../components/TextFileView.ts'
import type { WorkspaceLeaf } from '../../../workspace/workspace.ts'
import { darkHighlightStyle, darkTheme } from './cm6/cmTheme.ts'
import { createEditorCompletion } from './cm6/editorCompletion.ts'
import {
  createEmbedPreviewPlugin,
  embedTheme,
  refreshEmbedPreviews,
} from './cm6/embedExtension.ts'
import { frontmatterField } from './cm6/frontmatterField.ts'
import { frontmatterStateField } from '../../../lib/cm6/frontmatterState.ts'
import { headingsField } from '../../../lib/cm6/headingsField.ts'
import { inlineTagsField } from '../../../lib/cm6/inlineTagsField.ts'
import { inlineTagDecoField } from './cm6/inlineTagDecorations.ts'
import { createLivePreviewExtension } from './cm6/livePreviewExtension.ts'
import { outLinksField } from '../../../lib/cm6/outLinksField.ts'
import { editorMarkdownSyntaxExtension } from '../../../lib/cm6/parseMarkdown.ts'
import { createFileDropExtension } from './cm6/fileDropExtension.ts'
import { editorKeymap } from './cm6/markdownShortcuts.ts'
import {
  applyManagedFrontmatter,
  frontmatterSaveSync,
} from './cm6/frontmatterSave.ts'
import { createBaseCodeBlockExtension } from '../bases/baseCodeBlockExtension.ts'

/** Markdown 文本文件视图：TextFileView 负责文件读写，CM6 负责编辑。 */
export class MarkdownView extends TextFileView {
  private readonly messageEl: HTMLElement
  private readonly unwatchMetadata: (() => void)[]
  private cm: EditorView | null = null

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.contentEl.className = 'workspace-view-content markdown-editor'
    this.messageEl = document.createElement('div')
    this.messageEl.className = 'markdown-editor__message'
    this.contentEl.appendChild(this.messageEl)

    const refreshMetadata = () => {
      this.cm?.dispatch({ effects: refreshEmbedPreviews.of(undefined) })
    }
    this.unwatchMetadata = [
      this.app.metadataCache.on('changed', refreshMetadata),
      this.app.metadataCache.on('deleted', refreshMetadata),
      this.app.metadataCache.on('resolved', refreshMetadata),
    ]
  }

  getViewType(): string {
    return 'markdown'
  }

  protected getViewData(): string {
    return this.cm?.state.doc.toString() ?? ''
  }

  protected override beforeSave(file: string): void {
    if (this.cm) applyManagedFrontmatter(this.cm, file)
  }

  protected setViewData(data: string, clear: boolean): void {
    this.messageEl.style.display = 'none'
    if (!this.cm) {
      this.cm = new EditorView({
        doc: data,
        selection: { anchor: data.length },
        extensions: [
          basicSetup,
          [
            editorMarkdownSyntaxExtension,
            editorKeymap,
            syntaxHighlighting(darkHighlightStyle),
            darkTheme,
            frontmatterStateField,
            frontmatterField,
            inlineTagsField,
            inlineTagDecoField,
            headingsField,
            outLinksField,
            createLivePreviewExtension(
              (target) => this.app.metadataCache.resolveLink(target),
              async (path) => {
                await this.app.workspace.openLinkText(path)
              },
            ),
            createEmbedPreviewPlugin({
              getVault: () => this.app.getVault(),
              resolveLink: (target) =>
                this.app.metadataCache.resolveLink(target),
            }),
            createBaseCodeBlockExtension({
              metadata: this.app.metadataCache,
              openFile: async (path) => {
                await this.app.workspace.openLinkText(path)
              },
              sourcePath: () => this.file ?? undefined,
            }),
            embedTheme,
            createEditorCompletion(() =>
              this.app.metadataCache.getFileMetas(),
            ),
            createFileDropExtension((target) =>
              this.app.metadataCache.resolveLink(target)),
            EditorView.lineWrapping,
          ],
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return
            const saveSync = update.transactions.some((transaction) =>
              transaction.annotation(frontmatterSaveSync) === true)
            if (!saveSync) this.requestSave()
          }),
        ],
        parent: this.contentEl,
      })
      return
    }

    this.cm.dispatch({
      changes: { from: 0, to: this.cm.state.doc.length, insert: data },
      selection: { anchor: data.length },
      scrollIntoView: clear,
    })
  }

  protected override onFileError(message: string): void {
    this.messageEl.textContent = message
    this.messageEl.style.display = 'block'
  }

  override onClose(): void {
    this.unwatchMetadata.forEach((unwatch) => unwatch())
    super.onClose()
    this.cm?.destroy()
    this.cm = null
  }
}
