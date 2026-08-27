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

type FileSaveStatus = 'clean' | 'dirty' | 'saving'

/**
 * 与 vault 中单个文件关联的视图。
 * cnote 当前以相对路径标识文件；以后引入 TFile 时只需替换 file 的类型。
 */
export abstract class FileView extends ItemView {
  override readonly navigation = true
  file: string | null = null
  allowNoFile = false
  private loadVersion = 0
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
    this.updateNavigationButtons()
  }

  override setState(state: unknown): void {
    const path = filePathFromState(state)
    if (path === null && !this.allowNoFile) {
      void this.openFile(null)
      this.onFileError('无效的文件路径')
      this.updateNavigationButtons()
      return
    }
    void this.openFile(path)
    this.updateNavigationButtons()
  }

  override getState(): unknown {
    return this.file === null ? {} : { path: this.file }
  }

  protected async openFile(file: string | null): Promise<void> {
    if (file === this.file) return
    const version = ++this.loadVersion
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
      await this.onLoadFile(file)
    }
  }

  protected reloadFile(): void {
    const file = this.file
    if (file !== null) void this.onLoadFile(file)
  }

  protected abstract onLoadFile(file: string): void | Promise<void>

  protected onUnloadFile(_file: string): void | Promise<void> {}

  protected onFileError(_message: string): void {}

  protected onFilePathChanged(_file: string | null): void {}

  protected setFileSaveStatus(status: FileSaveStatus): void {
    this.saveStatusEl.classList.toggle(
      'file-view-navigation__save-status--saving',
      status === 'saving',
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
    this.saveStatusEl.title = '正在保存到本地'
    this.saveStatusEl.setAttribute('aria-label', '正在保存到本地')
    this.saveStatusEl.appendChild(createLucideElement(RefreshCw))
  }

  override onClose(): void {
    this.loadVersion++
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
  if (!state || typeof state !== 'object') return null
  const path = (state as { path?: unknown }).path
  return typeof path === 'string' && path !== '' ? path : null
}

/** 绑定文件且可以显式保存的视图。 */
export abstract class EditableFileView extends FileView {
  private savingOperations = 0

  abstract save(): void | Promise<void>
  abstract isDirty(): boolean

  protected notifySaveStateChanged(): void {
    this.setFileSaveStatus(
      this.savingOperations > 0
        ? 'saving'
        : this.isDirty()
          ? 'dirty'
          : 'clean',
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
