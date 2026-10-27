import { Notice } from './Notice.ts'
import { EditableFileView } from './FileView.ts'
import { Modal } from './Modal.ts'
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
  private conflictButton: HTMLButtonElement | null = null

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

  protected get autoSaveDelay(): number { return 1500 }

  protected canAutoSave(): boolean { return true }

  protected requestSave(delay = this.autoSaveDelay): void {
    this.dirty = true
    this.changeVersion++
    this.notifySaveStateChanged()
    this.cancelPendingSave()
    this.scheduleAutoSave(delay)
  }

  private scheduleAutoSave(delay: number, waitingForInteraction = false): void {
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null
      if (!this.canAutoSave()) {
        this.scheduleAutoSave(500, true)
        return
      }
      // Resume with a fresh idle interval instead of saving immediately on dismissal.
      if (waitingForInteraction) {
        this.scheduleAutoSave(this.autoSaveDelay)
        return
      }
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
      this.updateConflictAction()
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
        this.updateConflictAction()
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
    this.updateConflictAction()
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
      this.updateConflictAction()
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

  private updateConflictAction(): void {
    if (!this.conflictButton && this.externalConflict) {
      this.conflictButton = document.createElement('button')
      this.conflictButton.className = 'file-conflict-action'
      this.conflictButton.textContent = '处理保存冲突'
      this.conflictButton.onclick = () => { void this.openConflictResolution() }
      this.containerEl.prepend(this.conflictButton)
    }
    if (this.conflictButton) this.conflictButton.hidden = !this.externalConflict
  }

  private async openConflictResolution(): Promise<void> {
    const file = this.file
    if (!file) return
    try {
      const snapshot = await this.app.vault.readTextSnapshot(file)
      if (this.file !== file) return
      const local = this.getViewData()
      const version = this.changeVersion
      const modal = new Modal(this.containerEl.ownerDocument.body)
      modal.contentEl.classList.add('file-conflict-dialog')
      modal.contentEl.setAttribute('role', 'dialog')
      modal.contentEl.setAttribute('aria-label', '处理保存冲突')
      const title = document.createElement('h2')
      title.textContent = '处理保存冲突'
      const description = document.createElement('p')
      description.textContent = `${file}：可以保留编辑副本，或确认放弃编辑并重新加载。原文件不会被覆盖。`
      const columns = document.createElement('div')
      columns.className = 'file-conflict-dialog__columns'
      for (const [name, text] of [['当前编辑', local], ['磁盘版本', snapshot.content]]) {
        const label = document.createElement('label')
        label.textContent = name
        const area = document.createElement('textarea')
        area.readOnly = true; area.value = text; area.setAttribute('aria-label', name)
        label.append(area); columns.append(label)
      }
      const confirmation = document.createElement('label')
      const checkbox = document.createElement('input')
      checkbox.type = 'checkbox'
      confirmation.append(checkbox, '我确认放弃当前编辑，使用磁盘版本')
      const error = document.createElement('p')
      error.setAttribute('role', 'alert')
      const actions = document.createElement('div')
      actions.className = 'file-conflict-dialog__actions'
      const unchanged = () => {
        if (this.file !== file || this.changeVersion !== version || this.getViewData() !== local)
          throw new Error('编辑内容已变化，请关闭后重新打开冲突处理。')
      }
      const action = (name: string, task: () => Promise<void>) => {
        const button = document.createElement('button')
        button.textContent = name
        button.onclick = async () => {
          const buttons = [...actions.querySelectorAll('button')]
          buttons.forEach(button => { button.disabled = true })
          try { await task() } catch (cause) {
            error.textContent = cause instanceof Error ? cause.message : String(cause)
          } finally { buttons.forEach(button => { button.disabled = false }); reload.disabled = !checkbox.checked }
        }
        actions.append(button)
        return button
      }
      action('保存副本并重新加载', async () => {
        unchanged()
        const slash = file.lastIndexOf('/') + 1
        const dot = file.indexOf('.', slash)
        const split = dot < 0 ? file.length : dot
        const copy = `${file.slice(0, split)}.conflict-${crypto.randomUUID()}${file.slice(split)}`
        await this.app.vault.write(copy, local)
        new Notice(`编辑副本已保存：${copy}`)
        const latest = await this.app.vault.readTextSnapshot(file)
        unchanged()
        this.applyLoadedSnapshot(file, latest)
        modal.close()
      })
      const reload = action('放弃编辑并重新加载', async () => {
        if (!checkbox.checked) return
        unchanged()
        const latest = await this.app.vault.readTextSnapshot(file)
        unchanged()
        if (latest.contentHash !== snapshot.contentHash) throw new Error('磁盘版本已再次变化，请重新打开并核对内容。')
        this.applyLoadedSnapshot(file, latest)
        modal.close()
      })
      reload.disabled = true
      checkbox.onchange = () => { reload.disabled = !checkbox.checked }
      action('取消', async () => modal.close())
      modal.contentEl.append(title, description, columns, confirmation, error, actions)
      modal.open()
    } catch (error) {
      this.showSaveError(error instanceof Error ? error.message : String(error))
    }
  }

  private showSaveError(message: string): void {
    if (this.saveErrorNotice?.isShown()) {
      this.saveErrorNotice.setMessage(message).setDuration(5000)
    } else {
      this.saveErrorNotice = new Notice(message)
    }
  }
}
