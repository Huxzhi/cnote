import { ItemView } from './ItemView.ts'
import { Notice } from './Notice.ts'
import type { WorkspaceLeaf } from '../workspace/runtime.ts'
import type { FileExplorerApi } from '../plugins/core/file-explorer/fileExplorer.ts'
import {
  ChevronLeft,
  ChevronRight,
  createElement as createLucideElement,
  RefreshCw,
  type IconNode,
} from 'lucide'

type FileSaveStatus = 'clean' | 'dirty' | 'saving' | 'conflict'
export type FileViewPresentation = 'document' | 'image'
export type FileViewMode = 'view' | 'edit'

export type FileViewState = Record<string, unknown> & {
  path?: string
  mode: FileViewMode
  embedded: boolean
}

/**
 * 与 vault 中单个文件关联的视图。
 * cnote 当前以相对路径标识文件；以后引入 TFile 时只需替换 file 的类型。
 */
export abstract class FileView extends ItemView {
  override readonly navigation = true
  /** 嵌入宿主据此选择固定文档视口或内容自适应布局。 */
  readonly presentation: FileViewPresentation = 'document'
  file: string | null = null
  allowNoFile = false
  private loadVersion = 0
  private loadingVersion = 0
  private readonly downloadStatusEl: HTMLElement
  private viewState: FileViewState = {
    mode: 'view',
    embedded: false,
  }
  private stateInitialized = false
  private requestLayoutCallback: () => void = () => {}
  private stopWatchingFile: (() => void) | null = null
  private readonly backButton: HTMLButtonElement
  private readonly forwardButton: HTMLButtonElement
  private readonly pathEl: HTMLElement
  private readonly saveStatusEl: HTMLElement

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.containerEl.className =
      'workspace-view workspace-item-view workspace-file-view'
    const navigationEl = document.createElement('div')
    navigationEl.className = 'file-view-navigation'
    this.backButton = createNavigationButton('后退', ChevronLeft)
    this.forwardButton = createNavigationButton('前进', ChevronRight)
    this.pathEl = document.createElement('div')
    this.pathEl.className = 'file-view-navigation__path'
    this.saveStatusEl = document.createElement('span')
    this.saveStatusEl.className = 'file-view-navigation__save-status'
    this.saveStatusEl.setAttribute('aria-live', 'polite')
    this.saveStatusEl.hidden = true
    this.backButton.addEventListener('click', () => leaf.goBack())
    this.forwardButton.addEventListener('click', () => leaf.goForward())
    navigationEl.append(
      this.backButton,
      this.forwardButton,
      this.pathEl,
      this.saveStatusEl,
    )
    this.containerEl.insertBefore(navigationEl, this.contentEl)
    this.downloadStatusEl = document.createElement('div')
    this.downloadStatusEl.className = 'file-view-download-status'
    this.downloadStatusEl.setAttribute('role', 'status')
    this.downloadStatusEl.setAttribute('aria-live', 'polite')
    this.downloadStatusEl.textContent = '正在下载中…'
    this.downloadStatusEl.hidden = true
    this.containerEl.insertBefore(this.downloadStatusEl, this.contentEl)
    this.updateNavigationButtons()
    this.register(this.app.vault.on('modify', (path) => {
      if (path === this.file) this.onExternalFileModify(path)
    }))
    this.register(this.app.vault.on('entry-change', (paths) => {
      const file = this.file
      if (file !== null && paths.includes(file))
        this.onExternalFileModify(file)
    }))
  }

  override setState(state: unknown): void {
    const previous: FileViewState = {
      ...this.viewState,
      mode: this.getMode(),
      embedded: this.isEmbedded(),
    }
    const record = asRecord(state)
    this.stateInitialized = true
    this.viewState = {
      ...record,
      mode: this.normalizeMode(record.mode),
      embedded: record.embedded === true,
    }
    const path = filePathFromState(state)
    if (path === null && !this.allowNoFile) {
      void this.openFile(null)
      this.onFileError('无效的文件路径')
      this.updateNavigationButtons()
      this.onViewStateChanged(previous, this.viewState)
      return
    }
    void this.openFile(path)
    this.updateNavigationButtons()
    this.onViewStateChanged(previous, this.viewState)
  }

  override getState(): unknown {
    const state = {
      ...this.viewState,
      mode: this.getMode(),
      embedded: this.isEmbedded(),
    }
    delete state.path
    return this.file === null ? state : { ...state, path: this.file }
  }

  getMode(): FileViewMode {
    return this.stateInitialized
      ? this.viewState.mode
      : this.normalizeMode(undefined)
  }

  isEmbedded(): boolean {
    return this.viewState.embedded
  }

  isEditable(): this is EditableFileView {
    return false
  }

  override getCachePolicy(): 'keep-alive' {
    return 'keep-alive'
  }

  /** Workspace 创建临时嵌入 View 时注入；普通标签页保持为空操作。 */
  setRequestLayout(callback: () => void): void {
    this.requestLayoutCallback = callback
  }

  protected async openFile(file: string | null): Promise<void> {
    if (file === this.file) return
    const version = ++this.loadVersion
    this.loadingVersion++
    this.setDownloading(false)
    const previous = this.file
    if (previous !== null) await this.onUnloadFile(previous)
    if (version !== this.loadVersion) return
    this.stopWatchingFile?.()
    this.stopWatchingFile = null
    this.file = file
    this.onFilePathChanged(file)
    this.updateNavigationButtons()
    if (file !== null) {
      this.stopWatchingFile = this.app.vault.watchFile(file)
      await this.loadFileWithStatus(file)
    }
  }

  protected reloadFile(): void {
    const file = this.file
    if (file !== null) void this.loadFileWithStatus(file)
  }

  private async loadFileWithStatus(file: string): Promise<void> {
    const version = ++this.loadingVersion
    this.setDownloading(this.app.vault.getEntry(file)?.stat.availability === 'remote')
    try {
      await this.onLoadFile(file)
    } catch (error) {
      if (version === this.loadingVersion && this.file === file)
        this.onFileError(error instanceof Error ? error.message : `无法读取文件: ${file}`)
    } finally {
      if (version === this.loadingVersion) this.setDownloading(false)
    }
  }

  private setDownloading(downloading: boolean): void {
    this.downloadStatusEl.hidden = !downloading
    this.containerEl.classList.toggle('workspace-file-view--downloading', downloading)
    this.contentEl.inert = downloading
    this.contentEl.setAttribute('aria-busy', String(downloading))
  }

  protected abstract onLoadFile(file: string): void | Promise<void>

  protected onUnloadFile(_file: string): void | Promise<void> {}

  protected onFileError(_message: string): void {}

  protected onFilePathChanged(_file: string | null): void {}

  /** 同一个 View 实例收到模式或插件自定义状态变更时，由插件选择如何重绘。 */
  protected onViewStateChanged(
    _previous: Readonly<FileViewState>,
    _current: Readonly<FileViewState>,
  ): void {}

  protected normalizeMode(_mode: unknown): FileViewMode {
    return 'view'
  }

  /** 只读 FileView 默认重新读取；编辑页自行处理外部修改与冲突。 */
  protected onExternalFileModify(_file: string): void {
    this.reloadFile()
  }

  protected setFileSaveStatus(status: FileSaveStatus): void {
    this.saveStatusEl.classList.toggle(
      'file-view-navigation__save-status--saving',
      status === 'saving',
    )
    this.saveStatusEl.classList.toggle(
      'file-view-navigation__save-status--conflict',
      status === 'conflict',
    )
    this.saveStatusEl.replaceChildren()
    if (status === 'clean') {
      this.saveStatusEl.hidden = true
      this.saveStatusEl.removeAttribute('title')
      this.saveStatusEl.removeAttribute('aria-label')
      return
    }
    this.saveStatusEl.hidden = false
    if (status === 'dirty') {
      this.saveStatusEl.textContent = '已修改'
      this.saveStatusEl.title = '修改尚未保存到本地'
      this.saveStatusEl.setAttribute('aria-label', '已修改，尚未保存到本地')
      return
    }
    if (status === 'conflict') {
      this.saveStatusEl.textContent = '保存冲突'
      this.saveStatusEl.title = '文件已被其他程序修改，当前编辑尚未覆盖磁盘内容'
      this.saveStatusEl.setAttribute(
        'aria-label',
        '保存冲突，文件已被其他程序修改',
      )
      return
    }
    this.saveStatusEl.title = '正在保存到本地'
    this.saveStatusEl.setAttribute('aria-label', '正在保存到本地')
    this.saveStatusEl.appendChild(createLucideElement(RefreshCw))
  }

  protected requestLayout(): void {
    this.requestLayoutCallback()
  }

  override onClose(): void {
    this.loadVersion++
    this.loadingVersion++
    this.setDownloading(false)
    const file = this.file
    if (file !== null) void this.onUnloadFile(file)
    this.stopWatchingFile?.()
    this.stopWatchingFile = null
    this.file = null
  }

  private updateNavigationButtons(): void {
    this.backButton.disabled = !this.leaf.canGoBack()
    this.forwardButton.disabled = !this.leaf.canGoForward()
    this.renderPath(this.file ?? '')
  }

  private renderPath(path: string): void {
    this.pathEl.replaceChildren()
    this.pathEl.title = path
    if (path === '') return
    const parts = path.split('/')
    let current = ''
    parts.forEach((part, index) => {
      if (index > 0) {
        const separator = document.createElement('span')
        separator.className = 'file-view-navigation__separator'
        separator.textContent = '/'
        this.pathEl.appendChild(separator)
      }
      current = current === '' ? part : `${current}/${part}`
      if (index === parts.length - 1) {
        const file = document.createElement('button')
        file.type = 'button'
        file.className =
          'file-view-navigation__folder file-view-navigation__filename'
        file.textContent = part
        file.title = `在文件浏览器中显示 ${path}`
        file.addEventListener('click', () => {
          void this.revealInFileExplorer(path)
        })
        this.pathEl.appendChild(file)
        return
      }
      const folderPath = current
      const folder = document.createElement('button')
      folder.type = 'button'
      folder.className = 'file-view-navigation__folder'
      folder.textContent = part
      folder.title = `在文件浏览器中显示 ${folderPath}`
      folder.addEventListener('click', () => {
        void this.revealInFileExplorer(folderPath)
      })
      this.pathEl.appendChild(folder)
    })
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
}

function createNavigationButton(
  label: string,
  icon: IconNode,
): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'file-view-navigation__button'
  button.title = label
  button.setAttribute('aria-label', label)
  button.appendChild(createLucideElement(icon))
  return button
}

function filePathFromState(state: unknown): string | null {
  const path = asRecord(state).path
  return typeof path === 'string' && path !== '' ? path : null
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

/** 文件类型可选的第二种页面，负责编辑与显式保存。 */
export abstract class EditableFileView extends FileView {
  private savingOperations = 0

  abstract save(): void | Promise<void>
  abstract isDirty(): boolean

  /** A resolved save is not sufficient: some views report errors in their UI. */
  async prepareClose(): Promise<void> {
    await this.save()
    if (!this.canReplaceContent())
      throw new Error('笔记尚未保存或存在冲突，请处理后再关闭')
  }

  /** Automatic navigation must not replace pending writes or conflicted edits. */
  canReplaceContent(): boolean {
    return this.savingOperations === 0 && !this.isDirty() && this.getIdleSaveStatus() === 'clean'
  }

  override isEditable(): this is EditableFileView {
    return true
  }

  protected override normalizeMode(mode: unknown): FileViewMode {
    return mode === 'view' ? 'view' : 'edit'
  }

  protected override onExternalFileModify(_file: string): void {}

  protected getIdleSaveStatus(): FileSaveStatus {
    return this.isDirty() ? 'dirty' : 'clean'
  }

  protected notifySaveStateChanged(): void {
    this.setFileSaveStatus(
      this.savingOperations > 0
        ? 'saving'
        : this.getIdleSaveStatus(),
    )
  }

  protected async runWithSaveStatus<T>(
    operation: () => Promise<T>,
  ): Promise<T> {
    this.savingOperations++
    this.notifySaveStateChanged()
    try {
      return await operation()
    } finally {
      this.savingOperations--
      this.notifySaveStateChanged()
    }
  }
}
