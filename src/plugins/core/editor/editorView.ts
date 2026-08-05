import { syntaxHighlighting } from '@codemirror/language'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView, basicSetup } from 'codemirror'
import { TextFileView } from '../../../components/TextFileView.ts'
import type { WorkspaceLeaf } from '../../../workspace/workspace.ts'
import { darkHighlightStyle, darkTheme } from './cm6/cmTheme.ts'
import { createEditorCompletion } from './cm6/editorCompletion.ts'
import {
  createEmbedPreviewPlugin,
  embedTheme,
  refreshEmbedPreviews,
  type MarkdownEmbedExtensionContext,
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
  private embedRevision = 0

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.contentEl.className = 'workspace-view-content markdown-editor'
    this.messageEl = document.createElement('div')
    this.messageEl.className = 'markdown-editor__message'
    this.contentEl.appendChild(this.messageEl)

    const refreshMetadata = () => {
      this.embedRevision++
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
      const resolveLink = (target: string) =>
        this.app.metadataCache.resolveLink(target)
      const openLink = async (path: string) => {
        await this.app.workspace.openLinkText(path)
      }
      const getRevision = (path: string) => {
        const file = this.app.metadataCache.getFile(path)
        const revision =
          file?.contentHash ?? file?.sourceRevision ?? file?.mtime ?? ''
        return `${revision}:${this.embedRevision}`
      }
      const createNestedMarkdownExtensions = (
        context: MarkdownEmbedExtensionContext,
      ): Extension => [
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        editorMarkdownSyntaxExtension,
        syntaxHighlighting(darkHighlightStyle),
        darkTheme,
        inlineTagsField,
        inlineTagDecoField,
        createLivePreviewExtension(resolveLink, openLink, {
          previewOnly: true,
        }),
        createEmbedPreviewPlugin({
          getVault: () => this.app.getVault(),
          resolveLink,
          getSourcePath: () => context.sourcePath,
          getRevision,
          openLink,
          createMarkdownExtensions: createNestedMarkdownExtensions,
          embedStack: context.embedStack,
        }),
        createBaseCodeBlockExtension({
          metadata: this.app.metadataCache,
          openFile: openLink,
          sourcePath: () => context.sourcePath,
          previewOnly: true,
        }),
        embedTheme,
        EditorView.lineWrapping,
      ]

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
              resolveLink,
              openLink,
            ),
            createEmbedPreviewPlugin({
              getVault: () => this.app.getVault(),
              resolveLink,
              getSourcePath: () => this.file ?? undefined,
              getRevision,
              openLink,
              createMarkdownExtensions: createNestedMarkdownExtensions,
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
