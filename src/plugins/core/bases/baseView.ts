import { Code2, createElement as createLucideElement, Eye } from 'lucide'
import { TextFileView } from '../../../components/TextFileView.ts'
import type { WorkspaceLeaf } from '../../../workspace/runtime.ts'
import { renderBase } from './baseRenderer.ts'

export class BaseView extends TextFileView {
  private source = ''
  private readonly toolbarEl: HTMLElement
  private readonly previewEl: HTMLElement
  private readonly sourceEl: HTMLTextAreaElement
  private readonly sourceToggle: HTMLButtonElement
  private sourceVisible = false
  private viewName: string | undefined

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.contentEl.className = 'workspace-view-content base-file-view'
    this.toolbarEl = document.createElement('div')
    this.toolbarEl.className = 'base-file-view__toolbar'
    this.sourceToggle = document.createElement('button')
    this.sourceToggle.type = 'button'
    this.sourceToggle.className = 'base-file-view__source-toggle'
    this.sourceToggle.addEventListener('click', () => {
      this.sourceVisible = !this.sourceVisible
      this.updateSourceVisibility()
      this.persistViewState()
    })
    this.toolbarEl.appendChild(this.sourceToggle)

    this.sourceEl = document.createElement('textarea')
    this.sourceEl.className = 'base-file-view__source'
    this.sourceEl.spellcheck = false
    this.sourceEl.setAttribute('aria-label', 'Base YAML 配置')
    this.sourceEl.addEventListener('input', () => {
      this.source = this.sourceEl.value
      this.render()
      this.requestSave()
    })

    this.previewEl = document.createElement('div')
    this.previewEl.className = 'base-file-view__preview'
    this.contentEl.append(this.toolbarEl, this.sourceEl, this.previewEl)
    this.updateSourceVisibility()

    const refresh = () => this.render()
    this.register(this.app.metadataCache.on('changed', refresh))
    this.register(this.app.metadataCache.on('deleted', refresh))
    this.register(this.app.metadataCache.on('resolved', refresh))

  }

  getViewType(): string {
    return 'base'
  }

  override getState(): unknown {
    return {
      ...asRecord(super.getState()),
      sourceVisible: this.sourceVisible,
      ...(this.viewName ? { viewName: this.viewName } : {}),
    }
  }

  override setState(state: unknown): void {
    const record = asRecord(state)
    this.sourceVisible = record.sourceVisible === true
    this.viewName = typeof record.viewName === 'string'
      ? record.viewName
      : undefined
    this.updateSourceVisibility()
    super.setState(state)
  }

  protected getViewData(): string {
    return this.source
  }

  protected setViewData(data: string, _clear: boolean): void {
    this.source = data
    this.sourceEl.value = data
    this.render()
  }

  protected override onFileError(message: string): void {
    this.showMessage(message)
  }

  protected override onViewStateChanged(): void {
    this.updateSourceVisibility()
    this.render()
  }

  private render(): void {
    if (!this.file) return
    renderBase(this.previewEl, {
      source: this.source,
      metadata: this.app.metadataCache,
      openFile: async (path) => {
        await this.app.workspace.openFile(path)
      },
      sourcePath: this.file,
      viewName: this.viewName,
      onSourceChange: this.getMode() === 'view' ? undefined : (source, viewName) => {
        if (viewName) this.viewName = viewName
        this.source = source
        this.sourceEl.value = source
        this.requestSave()
        this.render()
        this.persistViewState()
      },
      onViewChange: (name) => {
        this.viewName = name
        this.persistViewState()
      },
    })
  }

  private showMessage(message: string): void {
    this.previewEl.replaceChildren()
    const element = document.createElement('div')
    element.className = 'base-renderer__message base-renderer__message--error'
    element.textContent = message
    this.previewEl.appendChild(element)
  }

  private updateSourceVisibility(): void {
    const readOnly = this.getMode() === 'view'
    this.toolbarEl.hidden = readOnly
    this.sourceEl.hidden = readOnly || !this.sourceVisible
    this.sourceToggle.title = this.sourceVisible
      ? '隐藏 Base 配置'
      : '编辑 Base 配置'
    this.sourceToggle.setAttribute(
      'aria-label',
      this.sourceVisible ? '隐藏 Base 配置' : '编辑 Base 配置',
    )
    this.sourceToggle.replaceChildren(
      createLucideElement(this.sourceVisible ? Eye : Code2),
    )
  }

  private persistViewState(): void {
    this.leaf.setViewData(this.getState())
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}
