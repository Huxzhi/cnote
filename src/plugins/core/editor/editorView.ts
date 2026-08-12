import { syntaxHighlighting } from '@codemirror/language'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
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
import { createInlineTagExtension } from './cm6/inlineTagDecorations.ts'
import { createLivePreviewExtension } from './cm6/livePreviewExtension.ts'
import { outLinksField } from '../../../lib/cm6/outLinksField.ts'
import { editorMarkdownSyntaxExtension } from '../../../lib/cm6/parseMarkdown.ts'
import { createFileDropExtension } from './cm6/fileDropExtension.ts'
import { editorKeymap } from './cm6/markdownShortcuts.ts'
import {
  applyManagedFrontmatter,
  frontmatterSaveSync,
} from './cm6/frontmatterSave.ts'
import { openTagFilesModal } from './tagFilesModal.ts'
import {
  readMarkdownRelatedOptions,
  renderRelatedPages as renderMarkdownRelatedPages,
  type MarkdownRelatedOptions,
} from './relatedPages.ts'
import type {
  MarkdownEditorExtensionContext,
  MarkdownEditorExtensionRegistry,
} from './cm6/extensionRegistry.ts'
import { refreshMarkdownEditorExtensions } from './cm6/extensionRegistry.ts'

/** Markdown 文本文件视图：TextFileView 负责文件读写，CM6 负责编辑。 */
export class MarkdownView extends TextFileView {
  private readonly messageEl: HTMLElement
  private readonly relatedPagesEl: HTMLElement
  private readonly unwatchMetadata: (() => void)[]
  private cm: EditorView | null = null
  private embedRevision = 0
  private relatedOptions: MarkdownRelatedOptions
  private readonly registeredExtensions = new Compartment()
  private readonly extensionRegistry: MarkdownEditorExtensionRegistry
  private readonly unwatchExtensions: () => void
  private mainExtensionContext: MarkdownEditorExtensionContext | null = null

  constructor(
    leaf: WorkspaceLeaf,
    extensionRegistry: MarkdownEditorExtensionRegistry,
  ) {
    super(leaf)
    this.extensionRegistry = extensionRegistry
    this.relatedOptions = this.getDefaultRelatedOptions()
    this.containerEl.classList.add('markdown-view')
    const scrollEl = document.createElement('div')
    scrollEl.className = 'markdown-view__scroll'
    this.contentEl.before(scrollEl)
    scrollEl.appendChild(this.contentEl)
    this.contentEl.className = 'workspace-view-content markdown-editor'
    this.messageEl = document.createElement('div')
    this.messageEl.className = 'markdown-editor__message'
    this.contentEl.appendChild(this.messageEl)
    this.relatedPagesEl = document.createElement('aside')
    this.relatedPagesEl.className = 'markdown-related-pages'
    this.relatedPagesEl.setAttribute('aria-label', '关联页面')
    this.relatedPagesEl.hidden = true
    scrollEl.appendChild(this.relatedPagesEl)

    const refreshMetadata = () => {
      this.embedRevision++
      this.refreshRegisteredExtensionData(true)
      this.renderRelatedPages()
    }
    this.unwatchMetadata = [
      this.app.metadataCache.on('changed', refreshMetadata),
      this.app.metadataCache.on('deleted', refreshMetadata),
      this.app.metadataCache.on('resolved', refreshMetadata),
    ]
    this.unwatchExtensions = extensionRegistry.onChange(() => {
      this.embedRevision++
      this.reconfigureRegisteredExtensions()
    })
  }

  getViewType(): string {
    return 'markdown'
  }

  override getState(): unknown {
    const fileState = super.getState()
    return {
      ...(isRecord(fileState) ? fileState : {}),
      ...this.relatedOptions,
    }
  }

  override setState(state: unknown): void {
    this.relatedOptions = readMarkdownRelatedOptions(
      state,
      this.getDefaultRelatedOptions(),
    )
    super.setState(state)
    this.refreshRegisteredExtensionData(false)
    this.renderRelatedPages()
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
      const openTag = (tag: string) => {
        const root = this.contentEl.ownerDocument.body
        openTagFilesModal(
          root,
          tag,
          this.app.metadataCache.getMarkdownFiles(),
          openLink,
        )
      }
      const getRevision = (path: string) => {
        const file = this.app.metadataCache.getFile(path)
        const revision =
          file?.contentHash ?? file?.sourceRevision ?? file?.mtime ?? ''
        return `${revision}:${this.embedRevision}`
      }
      const createNestedMarkdownExtensions = (
        context: MarkdownEmbedExtensionContext,
      ): Extension => {
        const extensionContext: MarkdownEditorExtensionContext = {
          app: this.app,
          leaf: this.leaf,
          scope: 'embed',
          previewOnly: true,
          sourcePath: () => context.sourcePath,
          getViewState: () => this.getState(),
          openFile: openLink,
          resolveLink,
          embedStack: context.embedStack,
        }
        return [
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          editorMarkdownSyntaxExtension,
          syntaxHighlighting(darkHighlightStyle),
          darkTheme,
          inlineTagsField,
          createInlineTagExtension(openTag),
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
          this.extensionRegistry.createExtensions(extensionContext),
          embedTheme,
          EditorView.lineWrapping,
        ]
      }

      this.mainExtensionContext = {
        app: this.app,
        leaf: this.leaf,
        scope: 'main',
        previewOnly: false,
        sourcePath: () => this.file ?? undefined,
        getViewState: () => this.getState(),
        openFile: openLink,
        resolveLink,
      }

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
            createInlineTagExtension(openTag),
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
            this.registeredExtensions.of(
              this.extensionRegistry.createExtensions(
                this.mainExtensionContext,
              ),
            ),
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
      this.renderRelatedPages()
      return
    }

    this.cm.dispatch({
      changes: { from: 0, to: this.cm.state.doc.length, insert: data },
      selection: { anchor: data.length },
      scrollIntoView: clear,
    })
    this.renderRelatedPages()
  }

  protected override onFileError(message: string): void {
    this.messageEl.textContent = message
    this.messageEl.style.display = 'block'
  }

  override onClose(): void {
    this.unwatchMetadata.forEach((unwatch) => unwatch())
    this.unwatchExtensions()
    super.onClose()
    this.cm?.destroy()
    this.cm = null
    this.mainExtensionContext = null
    this.relatedPagesEl.replaceChildren()
  }

  private getDefaultRelatedOptions(): MarkdownRelatedOptions {
    return {
      showBacklinksAtBottom:
        this.app.isDefaultBacklinksAtBottomEnabled(),
      showSameTagFilesAtBottom:
        this.app.isDefaultSameTagFilesAtBottomEnabled(),
    }
  }

  private renderRelatedPages(): void {
    renderMarkdownRelatedPages(this.relatedPagesEl, {
      getPath: () => this.file,
      getOptions: () => this.relatedOptions,
      getForwardLinks: (path) =>
        this.app.metadataCache.getResolvedLinks(path),
      getBacklinks: (path) =>
        this.app.metadataCache.getBacklinksForFile(path).sources,
      getMarkdownFiles: () => this.app.metadataCache.getMarkdownFiles(),
      openFile: async (path) => {
        await this.app.workspace.openLinkText(path)
      },
    })
  }

  private reconfigureRegisteredExtensions(): void {
    if (!this.cm || !this.mainExtensionContext) return
    const effects = [
      this.registeredExtensions.reconfigure(
        this.extensionRegistry.createExtensions(this.mainExtensionContext),
      ),
      refreshEmbedPreviews.of(undefined),
    ]
    this.cm.dispatch({ effects })
  }

  private refreshRegisteredExtensionData(refreshEmbeds: boolean): void {
    if (!this.cm) return
    const effects = [refreshMarkdownEditorExtensions.of(undefined)]
    if (refreshEmbeds) effects.push(refreshEmbedPreviews.of(undefined))
    this.cm.dispatch({ effects })
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
