import { syntaxHighlighting } from '@codemirror/language'
import { Compartment, EditorState, type EditorStateConfig, type Extension } from '@codemirror/state'
import { EditorView, basicSetup } from 'codemirror'
import { TextFileView } from '../../../components/TextFileView.ts'
import type { WorkspaceLeaf } from '../../../workspace/runtime.ts'
import { darkHighlightStyle, darkTheme } from './cm6/cmTheme.ts'
import { createEditorCompletion } from './cm6/editorCompletion.ts'
import {
  createEmbedPreviewPlugin,
  embedTheme,
  refreshEmbedPreviews,
  type MarkdownEmbedExtensionContext,
} from './cm6/embedExtension.ts'
import { frontmatterField, frontmatterSuggestions } from './cm6/frontmatterField.ts'
import { hideFrontmatterExtension } from './cm6/hideFrontmatterExtension.ts'
import { coloredEmphasisExtension } from './cm6/coloredEmphasis.ts'
import { textHighlightExtension } from './cm6/textHighlight.ts'
import { pasteLinkTitleExtension } from './cm6/pasteLinkTitle.ts'
import { chineseBracketsExtension } from './cm6/chineseBrackets.ts'
import { previewCopyFactory, previewCopyHandler } from './cm6/previewCopy.ts'
import { frontmatterStateField } from '../../../lib/cm6/frontmatterState.ts'
import { headingsField } from '../../../lib/cm6/headingsField.ts'
import { createLivePreviewExtension } from './cm6/livePreviewExtension.ts'
import { outLinksField } from '../../../lib/cm6/outLinksField.ts'
import { inlineTagsField } from '../../../lib/cm6/inlineTagsField.ts'
import {
  editorMarkdownSyntaxExtension,
  parseFromState,
} from '../../../lib/cm6/parseMarkdown.ts'
import { createFileDropExtension } from './cm6/fileDropExtension.ts'
import { paragraphIndentExtension } from './cm6/paragraphIndent.ts'
import { editorKeymap } from './cm6/markdownShortcuts.ts'
import {
  applyManagedFrontmatter,
  frontmatterSaveSync,
} from './cm6/frontmatterSave.ts'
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
import { MarkdownFileTitle } from './MarkdownFileTitle.ts'
import type { VaultTextSnapshot } from '../../../vault/vault.ts'
import {
  createMarkdownEditorContextMenu,
  type MarkdownEditorContextMenuRegistry,
} from './cm6/contextMenu.ts'

/** Markdown 文本文件视图：TextFileView 负责文件读写，CM6 负责编辑。 */
export class MarkdownView extends TextFileView {
  private readonly messageEl: HTMLElement
  private readonly scrollEl: HTMLElement
  private readonly relatedPagesSentinel: HTMLElement
  private readonly relatedPagesEl: HTMLElement
  private readonly unwatchMetadata: (() => void)[]
  private cm: EditorView | null = null
  private embedRevision = 0
  private relatedOptions: MarkdownRelatedOptions
  private readonly registeredExtensions = new Compartment()
  private readonly extensionRegistry: MarkdownEditorExtensionRegistry
  private readonly contextMenuRegistry: MarkdownEditorContextMenuRegistry
  private readonly unwatchExtensions: () => void
  private readonly fileTitle: MarkdownFileTitle
  private mainExtensionContext: MarkdownEditorExtensionContext | null = null
  private renderedMode: 'view' | 'edit' | null = null
  private disposeRelatedPages: () => void = () => {}
  private relatedPagesObserver: IntersectionObserver | null = null
  private relatedPagesNearViewport = false
  private relatedPagesDirty = true
  private cancelRelatedPagesFrame: (() => void) | null = null
  private readonly collapsedBacklinkSources = new Set<string>()

  constructor(
    leaf: WorkspaceLeaf,
    extensionRegistry: MarkdownEditorExtensionRegistry,
    contextMenuRegistry: MarkdownEditorContextMenuRegistry,
  ) {
    super(leaf)
    this.extensionRegistry = extensionRegistry
    this.contextMenuRegistry = contextMenuRegistry
    this.relatedOptions = this.getDefaultRelatedOptions()
    this.containerEl.classList.add('markdown-view')
    this.scrollEl = document.createElement('div')
    this.scrollEl.className = 'markdown-view__scroll'
    this.contentEl.before(this.scrollEl)
    this.scrollEl.appendChild(this.contentEl)
    this.fileTitle = new MarkdownFileTitle(this.contentEl, {
      getPath: () => this.file,
      save: () => this.save(),
      isDirty: () => this.isDirty(),
      rename: async (path, nextPath) => {
        const entry = this.app.vault.getEntry(path)
        if (!entry || entry.kind !== 'file')
          throw new Error(`文件不存在：${path}`)
        await this.app.fileManager.renameEntry(entry, nextPath)
      },
    })
    this.contentEl.className = 'workspace-view-content markdown-editor'
    this.messageEl = document.createElement('div')
    this.messageEl.className = 'markdown-editor__message'
    this.contentEl.appendChild(this.messageEl)
    this.relatedPagesEl = document.createElement('aside')
    this.relatedPagesEl.className = 'markdown-related-pages'
    this.relatedPagesEl.setAttribute('aria-label', '关联页面')
    this.relatedPagesEl.hidden = true
    this.relatedPagesSentinel = document.createElement('div')
    this.relatedPagesSentinel.className = 'markdown-related-pages__sentinel'
    this.scrollEl.append(this.relatedPagesSentinel, this.relatedPagesEl)
    this.observeRelatedPagesViewport()

    const refreshMetadataPath = () => {
      this.refreshRegisteredExtensionData(true)
      this.invalidateRelatedPages()
    }
    const refreshAllMetadata = () => {
      this.embedRevision++
      refreshMetadataPath()
    }
    this.unwatchMetadata = [
      // Path revisions already invalidate embeds that actually reference the
      // changed file. Do not rotate the global revision for an ordinary save,
      // otherwise every ![[]] widget is destroyed and recreated.
      this.app.metadataCache.on('changed', refreshMetadataPath),
      this.app.metadataCache.on('deleted', refreshMetadataPath),
      this.app.metadataCache.on('resolved', refreshAllMetadata),
      this.app.workspace.on('file-view-registry-change', () => {
        this.embedRevision++
        this.refreshRegisteredExtensionData(true)
      }),
    ]
    this.unwatchExtensions = extensionRegistry.onChange(() => {
      this.embedRevision++
      if (this.getMode() === 'view') this.reloadFile()
      else this.reconfigureRegisteredExtensions()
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
    this.invalidateRelatedPages()
  }

  protected getViewData(): string {
    return this.cm?.state.doc.toString() ?? ''
  }

  protected override beforeSave(file: string): void {
    if (this.cm?.state.field(frontmatterStateField, false)) {
      applyManagedFrontmatter(this.cm, file, new Date(), this.app.config.dateIgnoredFolders)
    }
  }

  protected override get autoSaveDelay(): number { return 5000 }

  protected override canAutoSave(): boolean {
    if (this.cm?.composing) return false
    const doc = this.containerEl.ownerDocument
    if (doc.querySelector('.modal-overlay, .menu[role="menu"]')) return false
    const active = doc.activeElement
    return !(active instanceof HTMLElement && this.containerEl.contains(active) &&
      active.matches('input, textarea, select'))
  }

  protected override acceptLoadedContent(
    file: string,
    snapshot: VaultTextSnapshot,
  ): Promise<void> {
    return this.app.metadataCache.acceptFileContent(
      file,
      snapshot.content,
      snapshot.contentHash,
    )
  }

  protected override writeFile(
    file: string,
    content: string,
    expectedContentHash: string,
  ): Promise<string> {
    if (!this.cm || !this.cm.state.field(frontmatterStateField, false) || this.cm.state.doc.toString() !== content)
      return super.writeFile(file, content, expectedContentHash)
    const parsed = parseFromState(this.cm.state)
    return this.app.metadataCache.writeEditorFile(file, content, {
      frontmatter: this.cm.state.field(frontmatterStateField).fields,
      links: parsed.outLinks,
      tags: parsed.inlineTags,
      tagReferences: parsed.tagReferences,
      lists: parsed.lists,
    }, expectedContentHash)
  }

  protected override onFilePathChanged(file: string | null): void {
    this.resetRelatedPages()
    this.fileTitle.setPath(file)
    this.fileTitle.setDisplayOptions({
      editable: this.getMode() === 'edit',
      hidden: this.isEmbedded(),
    })
  }

  protected setViewData(data: string, clear: boolean): void {
    this.messageEl.style.display = 'none'
    if (this.cm && this.renderedMode !== this.getMode()) this.destroyEditor()
    if (!this.cm || clear) {
      const resolveLink = (target: string) =>
        this.app.metadataCache.resolveLink(target, this.file ?? undefined)
      const openLink = async (path: string) => {
        await this.app.workspace.openFile(path)
      }
      const getRevision = (path: string) => {
        const revision = this.app.metadataCache.getRevision(path)
        return `${revision}:${this.embedRevision}`
      }
      const createNestedMarkdownExtensions = (
        context: MarkdownEmbedExtensionContext,
      ): Extension => {
        const resolveLink = (target: string) => this.app.metadataCache.resolveLink(target, context.sourcePath)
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
          previewCopyFactory.of(() => createNestedMarkdownExtensions(context)),
          previewCopyHandler,
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          editorMarkdownSyntaxExtension,
          hideFrontmatterExtension,
          textHighlightExtension(this.app, true),
          coloredEmphasisExtension(true),
          syntaxHighlighting(darkHighlightStyle),
          darkTheme,
          createLivePreviewExtension(resolveLink, openLink, {
            previewOnly: true,
          }),
          createEmbedPreviewPlugin({
            getVault: () => this.app.vault,
            getFileViewType: (path) =>
              this.app.workspace.getFileDisplayViewType(path),
            createFileView: (path, requestLayout) =>
              this.app.workspace.createFileView(path, requestLayout),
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

      if (this.getMode() === 'view') {
        this.installEditorState({
          doc: data,
          extensions: createNestedMarkdownExtensions({
            sourcePath: this.file ?? '',
            embedStack: [],
          }),
        })
        this.renderedMode = 'view'
        this.invalidateRelatedPages()
        this.requestLayout()
        return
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

      this.installEditorState({
        doc: data,
        selection: { anchor: data.length },
        extensions: [
          previewCopyFactory.of(() => createNestedMarkdownExtensions({
            sourcePath: this.file ?? '', embedStack: [],
          })),
          EditorView.editorAttributes.of({ class: 'cnote-main-editor' }),
          frontmatterSuggestions.of({
            getKeys: () => this.app.metadataCache.initialized ? this.app.metadataCache.getFrontmatterKeys() : [],
            getValues: key => this.app.metadataCache.initialized ? this.app.metadataCache.getFrontmatterValues(key) : [],
          }),
          basicSetup,
          [
            editorMarkdownSyntaxExtension,
            textHighlightExtension(this.app, false),
            coloredEmphasisExtension(false),
            pasteLinkTitleExtension(() => this.app.config.pasteLinkTitle),
            chineseBracketsExtension(() => this.app.config.chineseBracketConversion),
            paragraphIndentExtension(() => this.app.config.paragraphIndentSize),
            editorKeymap,
            syntaxHighlighting(darkHighlightStyle),
            darkTheme,
            frontmatterStateField,
            frontmatterField,
            headingsField,
            outLinksField,
            inlineTagsField,
            createLivePreviewExtension(
              resolveLink,
              openLink,
            ),
            createEmbedPreviewPlugin({
              getVault: () => this.app.vault,
              getFileViewType: (path) =>
                this.app.workspace.getFileDisplayViewType(path),
              createFileView: (path, requestLayout) =>
                this.app.workspace.createFileView(path, requestLayout),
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
            createEditorCompletion(
              () =>
                this.app.metadataCache.initialized
                  ? this.app.metadataCache
                      .getFiles()
                      .filter((file) => file.extension === '.md')
                      .map((file) => ({
                        path: file.path,
                        stem: file.stem,
                        mtime: file.mtime,
                        aliases: this.app.metadataCache.get(file.path)?.aliases,
                      }))
                  : [],
              (property) =>
                this.app.metadataCache.initialized ? this.app.metadataCache.getPropertyValues(property) : [],
              () => this.app.metadataCache.initialized ? this.app.metadataCache.getPropertyKeys() : [],
              () => this.app.config.textHighlight,
            ),
            createFileDropExtension(this.app.dragManager, (target) =>
              this.app.metadataCache.resolveLink(target, this.file ?? undefined)),
            createMarkdownEditorContextMenu({
              app: this.app,
              leaf: this.leaf,
              sourcePath: () => this.file ?? undefined,
              registry: this.contextMenuRegistry,
            }),
            EditorView.lineWrapping,
          ],
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return
            const saveSync = update.transactions.some((transaction) =>
              transaction.annotation(frontmatterSaveSync) === true)
            if (!saveSync) this.requestSave()
          }),
        ],
      })
      this.renderedMode = 'edit'
      this.invalidateRelatedPages()
      return
    }

    this.cm.dispatch({
      changes: { from: 0, to: this.cm.state.doc.length, insert: data },
      annotations: frontmatterSaveSync.of(true),
      selection: { anchor: data.length },
      scrollIntoView: clear,
    })
    this.invalidateRelatedPages()
  }

  private installEditorState(config: EditorStateConfig): void {
    const state = EditorState.create(config)
    if (this.cm) this.cm.setState(state)
    else this.cm = new EditorView({ state, parent: this.contentEl })
    this.scrollEl.scrollTop = 0
  }

  protected override onFileError(message: string): void {
    this.messageEl.textContent = message
    this.messageEl.style.display = 'block'
  }

  protected override onViewStateChanged(): void {
    this.fileTitle.setDisplayOptions({
      editable: this.getMode() === 'edit',
      hidden: this.isEmbedded(),
    })
    if (!this.cm || this.renderedMode === this.getMode()) return
    const data = this.cm.state.doc.toString()
    this.destroyEditor()
    this.setViewData(data, false)
  }

  override onClose(): void {
    this.unwatchMetadata.forEach((unwatch) => unwatch())
    this.unwatchExtensions()
    this.fileTitle.destroy()
    this.relatedPagesObserver?.disconnect()
    this.relatedPagesObserver = null
    this.cancelRelatedPagesRender()
    this.disposeRelatedPages()
    this.disposeRelatedPages = () => {}
    super.onClose()
    this.destroyEditor()
    this.relatedPagesEl.replaceChildren()
  }

  private getDefaultRelatedOptions(): MarkdownRelatedOptions {
    return {
      showBacklinksAtBottom:
        this.app.deviceSettings.showBacklinksAtBottom,
      showSameTagFilesAtBottom:
        this.app.deviceSettings.showSameTagFilesAtBottom,
    }
  }

  private invalidateRelatedPages(): void {
    this.relatedPagesDirty = true
    if (this.relatedPagesNearViewport || !this.relatedPagesObserver)
      this.scheduleRelatedPagesRender()
  }

  private resetRelatedPages(): void {
    this.cancelRelatedPagesRender()
    this.disposeRelatedPages()
    this.disposeRelatedPages = () => {}
    this.relatedPagesDirty = true
    this.relatedPagesEl.replaceChildren()
    this.relatedPagesEl.hidden = true
  }

  private scheduleRelatedPagesRender(): void {
    if (this.cancelRelatedPagesFrame || !this.relatedPagesDirty) return
    const view = this.containerEl.ownerDocument.defaultView
    const render = () => {
      this.cancelRelatedPagesFrame = null
      this.renderRelatedPagesNow()
    }
    if (view?.requestAnimationFrame) {
      const id = view.requestAnimationFrame(render)
      this.cancelRelatedPagesFrame = () => view.cancelAnimationFrame(id)
      return
    }
    const id = setTimeout(render, 0)
    this.cancelRelatedPagesFrame = () => clearTimeout(id)
  }

  private cancelRelatedPagesRender(): void {
    this.cancelRelatedPagesFrame?.()
    this.cancelRelatedPagesFrame = null
  }

  private observeRelatedPagesViewport(): void {
    const view = this.containerEl.ownerDocument.defaultView
    const Observer = view?.IntersectionObserver
    if (!Observer) {
      this.relatedPagesNearViewport = true
      return
    }
    this.relatedPagesObserver = new Observer(
      (entries) => {
        this.relatedPagesNearViewport = entries.some((entry) =>
          entry.isIntersecting)
        if (this.relatedPagesNearViewport)
          this.scheduleRelatedPagesRender()
      },
      {
        root: this.scrollEl,
        rootMargin: '400px 0px',
      },
    )
    this.relatedPagesObserver.observe(this.relatedPagesSentinel)
  }

  private renderRelatedPagesNow(): void {
    if (!this.app.metadataCache.initialized) return
    if (!this.relatedPagesDirty || !this.cm) return
    this.relatedPagesDirty = false
    this.disposeRelatedPages()
    this.disposeRelatedPages = () => {}
    if (this.isEmbedded()) {
      this.relatedPagesEl.replaceChildren()
      this.relatedPagesEl.hidden = true
      return
    }
    this.disposeRelatedPages = renderMarkdownRelatedPages(this.relatedPagesEl, {
      getPath: () => this.file,
      getOptions: () => this.relatedOptions,
      getForwardLinks: (path) =>
        this.app.metadataCache.getResolvedLinks(path),
      getBacklinks: (path) =>
        this.app.metadataCache.getBacklinksForFile(path).sources,
      getMarkdownFiles: () => this.app.metadataCache.values(),
      isBacklinkCollapsed: (path) =>
        this.collapsedBacklinkSources.has(path),
      setBacklinkCollapsed: (path, collapsed) => {
        if (collapsed) this.collapsedBacklinkSources.add(path)
        else this.collapsedBacklinkSources.delete(path)
      },
      resolveLink: (target, sourcePath) => this.app.metadataCache.resolveLink(target, sourcePath ?? this.file ?? undefined),
      openFile: async (path) => {
        await this.app.workspace.openFile(path)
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
    if (!this.app.metadataCache.initialized) return
    if (!this.cm) return
    const effects = [refreshMarkdownEditorExtensions.of(undefined)]
    if (refreshEmbeds) effects.push(refreshEmbedPreviews.of(undefined))
    this.cm.dispatch({ effects })
  }

  private destroyEditor(): void {
    const dom = this.cm?.dom
    this.cm?.destroy()
    dom?.remove()
    this.cm = null
    this.mainExtensionContext = null
    this.renderedMode = null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
