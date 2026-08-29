import { syntaxHighlighting } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { App } from '../../App.ts'
import { Modal } from '../../components/Modal.ts'
import { Notice } from '../../components/Notice.ts'
import { editorMarkdownSyntaxExtension } from '../../lib/cm6/parseMarkdown.ts'
import { basename } from '../../vault/adapters/VaultAdapter.ts'
import { darkHighlightStyle, darkTheme } from '../core/editor/cm6/cmTheme.ts'
import { hideFrontmatterExtension } from '../core/editor/cm6/hideFrontmatterExtension.ts'
import type { FileExplorerApi } from '../core/file-explorer/fileExplorer.ts'
import { createLivePreviewExtension } from '../core/editor/cm6/livePreviewExtension.ts'
import {
  analyzeFolder,
  type FolderOverviewAnalysis,
  type FolderOverviewEntry,
} from './folderOverview.ts'

export class FolderOverviewModal extends Modal {
  private readonly app: App
  private readonly folderPath: string
  private readonly resourceFolderNames: readonly string[]

  constructor(
    root: HTMLElement,
    app: App,
    folderPath: string,
    resourceFolderNames: readonly string[],
  ) {
    super(root)
    this.app = app
    this.folderPath = folderPath
    this.resourceFolderNames = resourceFolderNames
    this.contentEl.classList.add('folder-overview-modal')
  }

  override onOpen(): void {
    this.renderLoading()
    void this.loadAndRender()
  }

  private renderLoading(): void {
    const loading = document.createElement('div')
    loading.className = 'folder-overview-modal__loading'
    loading.textContent = '正在分析文件夹…'
    this.contentEl.replaceChildren(loading)
  }

  private async loadAndRender(): Promise<void> {
    try {
      await this.app.vault.whenReady()
      const analysis = analyzeFolder(
        this.folderPath,
        this.app.vault.getAllLoadedFiles(),
        this.resourceFolderNames,
      )
      let intro: string | null = null
      if (analysis.introPath) {
        try {
          intro = await this.app.vault.read(analysis.introPath)
        } catch {
          // metadata 可能来自缓存；说明文件暂时不可读时仍展示其余目录分析。
        }
      }
      if (!this.overlayEl.isConnected) return
      this.render(analysis, intro)
    } catch (error) {
      if (!this.overlayEl.isConnected) return
      const detail = error instanceof Error ? error.message : String(error)
      this.renderError(detail)
    }
  }

  private render(analysis: FolderOverviewAnalysis, intro: string | null): void {
    this.contentEl.replaceChildren()
    this.contentEl.appendChild(this.renderHeader(analysis))
    if (analysis.introPath && intro !== null)
      this.contentEl.appendChild(
        this.renderIntro(analysis.introPath, intro),
      )

    const body = document.createElement('div')
    body.className = 'folder-overview-modal__body'
    body.appendChild(this.renderStats(analysis))
    body.appendChild(this.renderCodeProject(analysis))

    if (!analysis.introPath || intro === null) {
      const hint = document.createElement('div')
      hint.className = 'folder-overview-modal__hint'
      hint.textContent = analysis.introPath
        ? `已找到 ${analysis.introPath}，但目前无法读取。`
        : analysis.folderPath
          ? `可在此目录添加 ${analysis.displayName}.md 或 README.md 作为顶部说明。`
          : '可在 Vault 根目录添加 README.md 作为顶部说明。'
      body.appendChild(hint)
    }

    body.appendChild(
      this.renderPathSection(
        '重要目录',
        analysis.importantFolders,
        '没有需要单独展示的重要子目录。',
        (entry) => void this.revealInFileExplorer(entry.path),
      ),
    )
    body.appendChild(
      this.renderPathSection(
        '重要文件',
        analysis.importantFiles,
        '此目录下没有重要文件。',
        (entry) => this.openFile(entry.path),
      ),
    )
    body.appendChild(this.renderResourceFolders(analysis))
    this.contentEl.appendChild(body)
  }

  private renderHeader(analysis: FolderOverviewAnalysis): HTMLElement {
    const header = document.createElement('header')
    header.className = 'folder-overview-modal__header'
    const titleGroup = document.createElement('div')
    titleGroup.className = 'folder-overview-modal__title-group'
    const eyebrow = document.createElement('div')
    eyebrow.className = 'folder-overview-modal__eyebrow'
    eyebrow.textContent = analysis.codeProject.isCodeProject
      ? '文件夹总览 · 代码项目'
      : '文件夹总览 · 内容目录'
    const title = document.createElement('h2')
    title.className = 'folder-overview-modal__title'
    title.textContent = analysis.displayName
    const path = document.createElement('div')
    path.className = 'folder-overview-modal__root-path'
    path.textContent = analysis.folderPath || '/'
    titleGroup.append(eyebrow, title, path)

    const close = document.createElement('button')
    close.type = 'button'
    close.className = 'folder-overview-modal__close'
    close.textContent = '×'
    close.title = '关闭'
    close.addEventListener('click', () => this.close())
    header.append(titleGroup, close)
    return header
  }

  private renderIntro(path: string, content: string): HTMLElement {
    const section = document.createElement('section')
    section.className = 'folder-overview-modal__intro'
    const bar = document.createElement('div')
    bar.className = 'folder-overview-modal__intro-bar'
    const label = document.createElement('span')
    label.textContent = basename(path)
    const open = document.createElement('button')
    open.type = 'button'
    open.textContent = '打开说明文件'
    open.addEventListener('click', () => this.openFile(path))
    bar.append(label, open)
    const editor = document.createElement('div')
    editor.className = 'folder-overview-modal__preview'
    section.append(bar, editor)

    const resolveLink = (target: string) =>
      this.app.metadataCache.resolveLink(target)
    const cm = new EditorView({
      doc: content,
      extensions: [
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        editorMarkdownSyntaxExtension,
        syntaxHighlighting(darkHighlightStyle),
        darkTheme,
        hideFrontmatterExtension,
        createLivePreviewExtension(
          resolveLink,
          async (target) => {
            await this.app.workspace.openFile(target)
          },
          { previewOnly: true },
        ),
        EditorView.lineWrapping,
      ],
      parent: editor,
    })
    this.register(() => cm.destroy())
    return section
  }

  private renderStats(analysis: FolderOverviewAnalysis): HTMLElement {
    const stats = document.createElement('div')
    stats.className = 'folder-overview-modal__stats'
    const values = [
      ['文件', analysis.totalFiles],
      ['子目录', analysis.totalFolders],
      ['重要文件', analysis.importantFiles.length],
      ['资源文件', analysis.resourceFiles.length],
    ] as const
    for (const [label, value] of values) {
      const item = document.createElement('div')
      item.className = 'folder-overview-modal__stat'
      const number = document.createElement('strong')
      number.textContent = String(value)
      const name = document.createElement('span')
      name.textContent = label
      item.append(number, name)
      stats.appendChild(item)
    }
    return stats
  }

  private renderCodeProject(analysis: FolderOverviewAnalysis): HTMLElement {
    const code = analysis.codeProject
    const section = this.createSection('目录类型分析', code.codeFileCount)
    section.classList.add('folder-overview-modal__code-section')
    const card = document.createElement('div')
    card.className = 'folder-overview-modal__code-card'
    card.classList.toggle(
      'folder-overview-modal__code-card--detected',
      code.isCodeProject,
    )
    const result = document.createElement('strong')
    result.textContent = code.isCodeProject
      ? '识别为代码项目'
      : '识别为普通内容目录'
    const reason = document.createElement('span')
    reason.textContent = code.isCodeProject
      ? `${code.codeFileCount} 个代码文件${
          code.projectMarkers.length > 0
            ? ` · ${code.projectMarkers.length} 个项目配置`
            : ''
        }`
      : '未发现足够的项目配置或代码文件'
    card.append(result, reason)

    if (code.languages.length > 0) {
      const languages = document.createElement('div')
      languages.className = 'folder-overview-modal__code-tags'
      for (const language of code.languages) {
        const tag = document.createElement('span')
        tag.textContent = `${language.name} ${language.count}`
        languages.appendChild(tag)
      }
      card.appendChild(languages)
    }
    if (code.projectMarkers.length > 0) {
      const markers = document.createElement('div')
      markers.className = 'folder-overview-modal__markers'
      markers.textContent = `依据：${code.projectMarkers.join('、')}`
      card.appendChild(markers)
    }
    section.appendChild(card)
    return section
  }

  private renderPathSection(
    titleText: string,
    entries: readonly FolderOverviewEntry[],
    emptyText: string,
    open: (entry: FolderOverviewEntry) => void,
  ): HTMLElement {
    const section = this.createSection(titleText, entries.length)
    if (entries.length === 0) {
      section.appendChild(this.createEmpty(emptyText))
      return section
    }
    const list = document.createElement('div')
    list.className = 'folder-overview-modal__path-list'
    for (const entry of entries) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'folder-overview-modal__path'
      button.textContent = entry.path
      button.title = entry.path
      button.addEventListener('click', () => open(entry))
      list.appendChild(button)
    }
    section.appendChild(list)
    return section
  }

  private renderResourceFolders(
    analysis: FolderOverviewAnalysis,
  ): HTMLElement {
    const section = this.createSection(
      '资源与归档目录',
      analysis.resourceFolders.length,
    )
    if (analysis.resourceFolders.length === 0) {
      section.appendChild(
        this.createEmpty('没有匹配到设置中配置的资源目录。'),
      )
      return section
    }
    const list = document.createElement('div')
    list.className = 'folder-overview-modal__resource-list'
    for (const folder of analysis.resourceFolders) {
      const row = document.createElement('button')
      row.type = 'button'
      row.className = 'folder-overview-modal__resource'
      const path = document.createElement('span')
      path.textContent = folder.path
      const count = document.createElement('span')
      count.textContent = `${folder.fileCount} 个文件 · ${folder.folderCount} 个目录`
      row.append(path, count)
      row.addEventListener('click', () => {
        void this.revealInFileExplorer(folder.path)
      })
      list.appendChild(row)
    }
    section.appendChild(list)
    return section
  }

  private async revealInFileExplorer(path: string): Promise<void> {
    try {
      const explorer = this.app.getPluginApi<FileExplorerApi>('file-explorer')
      if (explorer && await explorer.revealPath(path)) return
      new Notice(`无法在文件树中定位：${path}`)
    } catch (error) {
      console.error(`Reveal in file explorer failed: ${path}`, error)
      const detail = error instanceof Error ? error.message : String(error)
      new Notice(`文件树定位失败：${detail}`)
    }
  }

  private createSection(titleText: string, count: number): HTMLElement {
    const section = document.createElement('section')
    section.className = 'folder-overview-modal__section'
    const heading = document.createElement('h3')
    heading.textContent = titleText
    const countEl = document.createElement('span')
    countEl.textContent = String(count)
    heading.appendChild(countEl)
    section.appendChild(heading)
    return section
  }

  private createEmpty(text: string): HTMLElement {
    const empty = document.createElement('div')
    empty.className = 'folder-overview-modal__empty'
    empty.textContent = text
    return empty
  }

  private renderError(detail: string): void {
    const error = document.createElement('div')
    error.className = 'folder-overview-modal__error'
    error.textContent = `分析失败：${detail}`
    this.contentEl.replaceChildren(error)
  }

  private openFile(path: string): void {
    this.close()
    this.app.workspace.openFile(path)
  }
}
