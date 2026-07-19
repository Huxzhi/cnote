import { Notice } from './Notice.ts'
import { EditableFileView } from './FileView.ts'
import type { WorkspaceLeaf } from '../workspace/workspace.ts'

/**
 * 文本文件视图基类：统一读取、写入、延迟保存和文件错误反馈。
 * 子类只需要把字符串数据映射到自己的展示或编辑器。
 */
export abstract class TextFileView extends EditableFileView {
  private saveTimer: number | null = null
  private saveErrorNotice: Notice | null = null
  private readonly unwatchVault: () => void
  private dirty = false
  private changeVersion = 0
  private savePromise: Promise<void> | null = null

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.unwatchVault = this.app.on('vault-changed', () => this.reloadFile())
  }

  protected abstract getViewData(): string
  protected abstract setViewData(data: string, clear: boolean): void

  protected beforeSave(_file: string): void {}

  protected requestSave(delay = 1500): void {
    this.dirty = true
    this.changeVersion++
    this.cancelPendingSave()
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null
      void this.save()
    }, delay)
  }

  protected override async onLoadFile(file: string): Promise<void> {
    const vault = this.app.getVault()
    if (!vault) {
      this.onFileError('尚未打开文件夹')
      return
    }
    try {
      const content = await vault.read(file)
      if (this.file !== file) return
      this.cancelPendingSave()
      this.setViewData(content, true)
      this.dirty = false
    } catch {
      if (this.file === file) this.onFileError(`文件不存在: ${file}`)
    }
  }

  protected override async onUnloadFile(_file: string): Promise<void> {
    if (this.saveTimer === null) return
    this.cancelPendingSave()
    await this.save()
  }

  async save(): Promise<void> {
    this.cancelPendingSave()
    if (this.savePromise) return this.savePromise
    if (!this.dirty) return
    this.savePromise = this.performSave()
    try {
      await this.savePromise
    } finally {
      this.savePromise = null
    }
  }

  isDirty(): boolean {
    return this.dirty
  }

  private async performSave(): Promise<void> {
    const file = this.file
    if (file === null) return
    this.beforeSave(file)
    const content = this.getViewData()
    const version = this.changeVersion
    const vault = this.app.getVault()
    if (!vault) {
      this.showSaveError('保存失败：尚未打开文件夹')
      return
    }
    try {
      if (!(await vault.stat(file))) {
        this.showSaveError(`保存失败：文件不存在 ${file}`)
        return
      }
      await vault.write(file, content)
      // 保存期间可能继续输入；仅在内容没有继续变化时标记为干净。
      if (version === this.changeVersion) {
        this.dirty = false
      } else {
        // 不用旧快照覆盖保存期间的新输入；下一轮基于最新文档重新生成 frontmatter。
        this.requestSave()
      }
      this.saveErrorNotice?.hide()
      this.saveErrorNotice = null
      const time = new Date().toLocaleTimeString('zh-CN', { hour12: false })
      this.app.workspace.setStatusBar('right', `已保存 ${time}`)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      this.showSaveError(`保存失败：${detail}`)
    }
  }

  override onClose(): void {
    this.unwatchVault()
    super.onClose()
  }

  private cancelPendingSave(): void {
    if (this.saveTimer === null) return
    clearTimeout(this.saveTimer)
    this.saveTimer = null
  }

  private showSaveError(message: string): void {
    if (this.saveErrorNotice?.isShown()) {
      this.saveErrorNotice.setMessage(message).setDuration(5000)
    } else {
      this.saveErrorNotice = new Notice(message)
    }
  }
}
