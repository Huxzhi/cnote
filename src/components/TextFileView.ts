import { Notice } from './Notice.ts'
import { EditableFileView } from './FileView.ts'
import {
  VaultWriteConflictError,
  type VaultTextSnapshot,
} from '../vault/vault.ts'

/**
 * 文本文件视图基类：统一读取、写入、延迟保存和文件错误反馈。
 * 子类只需要把字符串数据映射到自己的展示或编辑器。
 */
export abstract class TextFileView extends EditableFileView {
  private saveTimer: number | null = null
  private saveErrorNotice: Notice | null = null
  private dirty = false
  private changeVersion = 0
  private savePromise: Promise<void> | null = null
  private baseContentHash: string | null = null
  private externalConflict = false
  private externalCheckVersion = 0
  private writingFile = false

  protected abstract getViewData(): string
  protected abstract setViewData(data: string, clear: boolean): void

  protected beforeSave(_file: string): void {}

  protected acceptLoadedContent(
    _file: string,
    _snapshot: VaultTextSnapshot,
  ): void | Promise<void> {}

  protected writeFile(
    file: string,
    content: string,
    expectedContentHash: string,
  ): Promise<string> {
    return this.app.vault.writeText(file, content, { expectedContentHash })
  }

  protected requestSave(delay = 1500): void {
    this.dirty = true
    this.changeVersion++
    this.notifySaveStateChanged()
    this.cancelPendingSave()
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null
      void this.save()
    }, delay)
  }

  protected override async onLoadFile(file: string): Promise<void> {
    const vault = this.app.vault
    if (!vault) {
      this.onFileError('尚未打开文件夹')
      return
    }
    try {
      const snapshot = await vault.readTextSnapshot(file)
      if (this.file !== file) return
      this.applyLoadedSnapshot(file, snapshot)
    } catch (error) {
      if (this.file === file)
        this.onFileError(error instanceof Error ? error.message : `无法读取文件: ${file}`)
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
    this.savePromise = this.runWithSaveStatus(() => this.performSave())
    try {
      await this.savePromise
    } finally {
      this.savePromise = null
    }
  }

  isDirty(): boolean {
    return this.dirty
  }

  protected override getIdleSaveStatus(): 'clean' | 'dirty' | 'conflict' {
    return this.externalConflict
      ? 'conflict'
      : this.dirty
        ? 'dirty'
        : 'clean'
  }

  protected override onExternalFileModify(file: string): void {
    if (this.writingFile) return
    const version = ++this.externalCheckVersion
    void this.inspectExternalModification(file, version)
  }

  private async performSave(): Promise<void> {
    const file = this.file
    if (file === null) return
    this.beforeSave(file)
    const content = this.getViewData()
    const version = this.changeVersion
    const vault = this.app.vault
    if (!vault) {
      this.showSaveError('保存失败：尚未打开文件夹')
      return
    }
    const expectedContentHash = this.baseContentHash
    if (expectedContentHash === null) {
      this.showSaveError('保存失败：缺少文件读取基线，请重新打开文件')
      return
    }
    try {
      if (!(await vault.stat(file))) {
        this.showSaveError(`保存失败：文件不存在 ${file}`)
        return
      }
      this.writingFile = true
      const contentHash = await this.writeFile(
        file,
        content,
        expectedContentHash,
      )
      this.baseContentHash = contentHash
      this.externalConflict = false
      // 保存期间可能继续输入；仅在内容没有继续变化时标记为干净。
      if (version === this.changeVersion) {
        this.dirty = false
        this.notifySaveStateChanged()
      } else {
        // 不用旧快照覆盖保存期间的新输入；下一轮基于最新文档重新生成 frontmatter。
        this.requestSave()
      }
      this.saveErrorNotice?.hide()
      this.saveErrorNotice = null
      const time = new Date().toLocaleTimeString('zh-CN', { hour12: false })
      this.app.workspace.setStatusBar('right', `已保存 ${time}`)
    } catch (error) {
      if (error instanceof VaultWriteConflictError) {
        this.externalConflict = true
        this.notifySaveStateChanged()
        this.app.workspace.setStatusBar('right', '文件保存冲突')
        this.showSaveError(
          `保存冲突：${file} 已被其他程序修改，当前编辑内容尚未覆盖磁盘文件`,
        )
        return
      }
      const detail = error instanceof Error ? error.message : String(error)
      this.showSaveError(`保存失败：${detail}`)
    } finally {
      this.writingFile = false
    }
  }

  private applyLoadedSnapshot(
    file: string,
    snapshot: VaultTextSnapshot,
  ): void {
    this.externalCheckVersion++
    this.cancelPendingSave()
    this.setViewData(snapshot.content, true)
    this.baseContentHash = snapshot.contentHash
    this.externalConflict = false
    this.dirty = false
    this.notifySaveStateChanged()
    // The exact file contents and save baseline are usable immediately.
    // Metadata verification is derived work and must not delay first paint.
    const refreshMetadata = () => {
      try {
        void Promise.resolve(this.acceptLoadedContent(file, snapshot)).catch(
          (error) => {
            console.error(`Metadata refresh failed for ${file}:`, error)
          },
        )
      } catch (error) {
        console.error(`Metadata refresh failed for ${file}:`, error)
      }
    }
    const view = this.containerEl.ownerDocument.defaultView
    if (view) view.setTimeout(refreshMetadata, 0)
    else setTimeout(refreshMetadata, 0)
  }

  private async inspectExternalModification(
    file: string,
    version: number,
  ): Promise<void> {
    try {
      const snapshot = await this.app.vault.readTextSnapshot(file)
      if (
        version !== this.externalCheckVersion ||
        this.file !== file ||
        snapshot.contentHash === this.baseContentHash
      ) return
      if (!this.dirty) {
        this.applyLoadedSnapshot(file, snapshot)
        return
      }
      this.externalConflict = true
      this.notifySaveStateChanged()
      this.app.workspace.setStatusBar('right', '检测到文件外部修改')
      this.showSaveError(
        `文件冲突：${file} 已被其他程序修改，当前编辑内容已保留且不会自动覆盖`,
      )
    } catch {
      // Delete/rename events have their own lifecycle. The save path still
      // performs an existence and version check before writing.
    }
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
