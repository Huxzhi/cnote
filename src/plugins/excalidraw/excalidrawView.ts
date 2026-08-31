import {
  Excalidraw,
  exportToSvg,
  getNonDeletedElements,
  serializeAsJSON,
} from '@excalidraw/excalidraw'
import type { OrderedExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { AppState, BinaryFiles } from '@excalidraw/excalidraw/types'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { EditableFileView } from '../../components/FileView.ts'
import { Notice } from '../../components/Notice.ts'
import type { WorkspaceLeaf } from '../../workspace/runtime.ts'
import { VaultWriteConflictError } from '../../vault/vault.ts'
import { parseExcalidrawDocument } from './excalidrawDocument.ts'
import {
  parseExcalidrawScene,
  type ExcalidrawScene,
} from './excalidrawScene.ts'

export class ExcalidrawView extends EditableFileView {
  override readonly presentation = 'image' as const
  private readonly editorEl: HTMLElement
  private readonly previewEl: HTMLElement
  private readonly messageEl: HTMLElement
  private root: Root | null = null
  private path = ''
  private sceneLoadVersion = 0
  private previewLoadVersion = 0
  private saveTimer: number | null = null
  private serializedScene: string | null = null
  private savePromise: Promise<void> | null = null
  private saveErrorNotice: Notice | null = null
  private baseContentHash: string | null = null
  private externalConflict = false
  private externalCheckVersion = 0
  private writingFile = false
  private serializeDocument: (sceneJson: string) => string = (sceneJson) =>
    sceneJson

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.contentEl.className = 'workspace-view-content excalidraw-view'
    this.editorEl = document.createElement('div')
    this.editorEl.className = 'excalidraw-view__editor'
    this.previewEl = document.createElement('div')
    this.previewEl.className = 'excalidraw-preview-view'
    this.previewEl.hidden = true
    this.messageEl = document.createElement('div')
    this.messageEl.className = 'excalidraw-view__message'
    this.contentEl.append(this.editorEl, this.previewEl, this.messageEl)
  }

  getViewType(): string {
    return 'excalidraw'
  }

  protected onLoadFile(file: string): void {
    if (this.getMode() === 'view') void this.loadPreview(file)
    else void this.load(file)
  }

  protected override onViewStateChanged(): void {
    const file = this.file
    if (!file) return
    if (this.getMode() === 'view') {
      this.sceneLoadVersion++
      this.root?.unmount()
      this.root = null
      this.editorEl.replaceChildren()
      void this.loadPreview(file)
    } else {
      this.previewLoadVersion++
      this.previewEl.replaceChildren()
      void this.load(file)
    }
  }

  protected override onFileError(message: string): void {
    this.showMessage(message)
  }

  onClose(): void {
    this.sceneLoadVersion++
    this.previewLoadVersion++
    this.cancelSaveTimer()
    void this.save()
    super.onClose()
    this.root?.unmount()
    this.root = null
  }

  private async load(path: string): Promise<void> {
    const version = ++this.sceneLoadVersion
    this.cancelSaveTimer()
    await this.save()
    if (version !== this.sceneLoadVersion) return
    this.serializedScene = null
    this.notifySaveStateChanged()
    this.path = path
    const vault = this.app.vault
    if (!vault) {
      this.showMessage('尚未打开文件夹')
      return
    }

    let scene: ExcalidrawScene
    try {
      const snapshot = await vault.readTextSnapshot(path)
      const document = parseExcalidrawDocument(snapshot.content, path)
      scene = parseExcalidrawScene(document.sceneJson)
      this.serializeDocument = document.serialize
      this.baseContentHash = snapshot.contentHash
      this.externalConflict = false
    } catch (error) {
      if (version === this.sceneLoadVersion) {
        const detail = error instanceof Error ? error.message : String(error)
        this.showMessage(`无法打开 Excalidraw 文件: ${detail}`)
      }
      return
    }
    if (version !== this.sceneLoadVersion) return

    this.showEditor()
    this.root ??= createRoot(this.editorEl)
    this.root.render(
      createElement(Excalidraw, {
        key: `${path}:${version}`,
        initialData: {
          elements: scene.elements,
          appState: scene.appState,
          files: scene.files,
        },
        langCode: 'zh-CN',
        onChange: (
          elements: readonly OrderedExcalidrawElement[],
          appState: AppState,
          files: BinaryFiles,
        ) => {
          if (version !== this.sceneLoadVersion) return
          this.serializedScene = serializeAsJSON(
            elements,
            appState,
            files,
            'local',
          )
          this.notifySaveStateChanged()
          this.armSave()
        },
      }),
    )
  }

  private armSave(): void {
    this.cancelSaveTimer()
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null
      void this.save()
    }, 1200)
  }

  private cancelSaveTimer(): void {
    if (this.saveTimer === null) return
    clearTimeout(this.saveTimer)
    this.saveTimer = null
  }

  async save(): Promise<void> {
    this.cancelSaveTimer()
    if (this.savePromise) return this.savePromise
    const sceneJson = this.serializedScene
    const path = this.path
    if (!sceneJson || path === '') {
      this.notifySaveStateChanged()
      return
    }
    const pending = this.runWithSaveStatus(() =>
      this.performSave(path, sceneJson))
    this.savePromise = pending
    try {
      await pending
    } finally {
      if (this.savePromise === pending) this.savePromise = null
    }
  }

  private async performSave(path: string, sceneJson: string): Promise<void> {
    const vault = this.app.vault
    if (!vault) {
      this.showSaveError('保存 Excalidraw 失败：尚未打开文件夹')
      return
    }
    const expectedContentHash = this.baseContentHash
    if (expectedContentHash === null) {
      this.showSaveError(
        '保存 Excalidraw 失败：缺少文件读取基线，请重新打开文件',
      )
      return
    }
    try {
      if (!(await vault.stat(path))) {
        this.showSaveError(`保存 Excalidraw 失败：文件不存在 ${path}`)
        return
      }
      const content = this.serializeDocument(sceneJson)
      this.writingFile = true
      this.baseContentHash = await vault.writeText(path, content, {
        expectedContentHash,
      })
      this.externalConflict = false
      if (this.serializedScene === sceneJson) {
        this.serializedScene = null
      } else {
        this.armSave()
      }
      this.notifySaveStateChanged()
      this.saveErrorNotice?.hide()
      this.saveErrorNotice = null
      const time = new Date().toLocaleTimeString('zh-CN', { hour12: false })
      this.app.workspace.setStatusBar('right', `Excalidraw 已保存 ${time}`)
    } catch (error) {
      // 保留未写入或保存期间继续修改的场景，下次变更或关闭时再尝试。
      this.serializedScene ??= sceneJson
      this.notifySaveStateChanged()
      if (error instanceof VaultWriteConflictError) {
        this.externalConflict = true
        this.notifySaveStateChanged()
        this.app.workspace.setStatusBar('right', 'Excalidraw 保存冲突')
        this.showSaveError(
          `保存冲突：${path} 已被其他程序修改，当前绘图尚未覆盖磁盘文件`,
        )
        return
      }
      this.app.workspace.setStatusBar('right', 'Excalidraw 保存失败')
      const detail = error instanceof Error ? error.message : String(error)
      this.showSaveError(`保存 Excalidraw 失败：${detail}`)
    } finally {
      this.writingFile = false
    }
  }

  isDirty(): boolean {
    return this.serializedScene !== null
  }

  protected override getIdleSaveStatus(): 'clean' | 'dirty' | 'conflict' {
    return this.externalConflict
      ? 'conflict'
      : this.isDirty()
        ? 'dirty'
        : 'clean'
  }

  protected override onExternalFileModify(file: string): void {
    if (this.writingFile) return
    const version = ++this.externalCheckVersion
    void this.inspectExternalModification(file, version)
  }

  private async loadPreview(path: string): Promise<void> {
    const version = ++this.previewLoadVersion
    this.previewEl.replaceChildren()
    this.editorEl.hidden = true
    this.previewEl.hidden = false
    this.messageEl.textContent = '正在生成 Excalidraw 预览…'
    this.messageEl.style.display = 'grid'
    try {
      const snapshot = await this.app.vault.readTextSnapshot(path)
      if (
        version !== this.previewLoadVersion ||
        this.file !== path ||
        this.getMode() !== 'view'
      ) return
      this.baseContentHash = snapshot.contentHash
      this.externalConflict = false
      const document = parseExcalidrawDocument(snapshot.content, path)
      const scene = parseExcalidrawScene(document.sceneJson)
      const svg = await exportToSvg({
        elements: getNonDeletedElements(scene.elements),
        appState: {
          ...scene.appState,
          exportBackground: scene.appState?.exportBackground ?? true,
          viewBackgroundColor:
            scene.appState?.viewBackgroundColor ?? '#ffffff',
        },
        files: scene.files ?? null,
        exportPadding: 16,
        renderEmbeddables: true,
      })
      if (
        version !== this.previewLoadVersion ||
        this.file !== path ||
        this.getMode() !== 'view'
      ) return
      svg.setAttribute('role', 'img')
      svg.setAttribute('aria-label', path)
      this.messageEl.style.display = 'none'
      this.previewEl.replaceChildren(svg)
      this.requestLayout()
    } catch (error) {
      if (version !== this.previewLoadVersion || this.file !== path) return
      const detail = error instanceof Error ? error.message : String(error)
      this.showMessage(`无法生成 Excalidraw 预览：${detail}`)
    }
  }

  private async inspectExternalModification(
    path: string,
    version: number,
  ): Promise<void> {
    try {
      const snapshot = await this.app.vault.readTextSnapshot(path)
      if (
        version !== this.externalCheckVersion ||
        this.file !== path ||
        snapshot.contentHash === this.baseContentHash
      ) return
      if (!this.isDirty()) {
        this.onLoadFile(path)
        return
      }
      this.externalConflict = true
      this.notifySaveStateChanged()
      this.app.workspace.setStatusBar('right', '检测到 Excalidraw 外部修改')
      this.showSaveError(
        `文件冲突：${path} 已被其他程序修改，当前绘图已保留且不会自动覆盖`,
      )
    } catch {
      // Delete and rename are handled by the surrounding FileView lifecycle.
    }
  }

  private showSaveError(message: string): void {
    if (this.saveErrorNotice?.isShown()) {
      this.saveErrorNotice.setMessage(message).setDuration(5000)
    } else {
      this.saveErrorNotice = new Notice(message)
    }
  }

  private showMessage(text: string): void {
    this.root?.unmount()
    this.root = null
    this.editorEl.replaceChildren()
    this.editorEl.hidden = true
    this.previewEl.hidden = true
    this.messageEl.textContent = text
    this.messageEl.style.display = 'grid'
  }

  private showEditor(): void {
    this.editorEl.hidden = false
    this.previewEl.hidden = true
    this.messageEl.style.display = 'none'
  }
}
