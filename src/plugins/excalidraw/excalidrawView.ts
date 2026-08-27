import { Excalidraw, serializeAsJSON } from '@excalidraw/excalidraw'
import type { OrderedExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { AppState, BinaryFiles } from '@excalidraw/excalidraw/types'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { EditableFileView } from '../../components/FileView.ts'
import { Notice } from '../../components/Notice.ts'
import type { WorkspaceLeaf } from '../../workspace/runtime.ts'
import { parseExcalidrawDocument } from './excalidrawDocument.ts'

interface ExcalidrawScene {
  type: 'excalidraw'
  version?: number
  source?: string
  elements: readonly OrderedExcalidrawElement[]
  appState?: Partial<AppState>
  files?: BinaryFiles
}

export class ExcalidrawView extends EditableFileView {
  private readonly editorEl: HTMLElement
  private readonly messageEl: HTMLElement
  private root: Root | null = null
  private path = ''
  private sceneLoadVersion = 0
  private saveTimer: number | null = null
  private serializedScene: string | null = null
  private savePromise: Promise<void> | null = null
  private saveErrorNotice: Notice | null = null
  private serializeDocument: (sceneJson: string) => string = (sceneJson) =>
    sceneJson

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.contentEl.className = 'workspace-view-content excalidraw-view'
    this.editorEl = document.createElement('div')
    this.editorEl.className = 'excalidraw-view__editor'
    this.messageEl = document.createElement('div')
    this.messageEl.className = 'excalidraw-view__message'
    this.contentEl.append(this.editorEl, this.messageEl)
  }

  getViewType(): string {
    return 'excalidraw'
  }

  protected onLoadFile(file: string): void {
    void this.load(file)
  }

  protected override onFileError(message: string): void {
    this.showMessage(message)
  }

  onClose(): void {
    this.sceneLoadVersion++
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
      const document = parseExcalidrawDocument(await vault.read(path), path)
      scene = parseScene(document.sceneJson)
      this.serializeDocument = document.serialize
    } catch (error) {
      if (version === this.sceneLoadVersion) {
        const detail = error instanceof Error ? error.message : String(error)
        this.showMessage(`无法打开 Excalidraw 文件: ${detail}`)
      }
      return
    }
    if (version !== this.sceneLoadVersion) return

    this.hideMessage()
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
    try {
      if (!(await vault.stat(path))) {
        this.showSaveError(`保存 Excalidraw 失败：文件不存在 ${path}`)
        return
      }
      const content = this.serializeDocument(sceneJson)
      await vault.write(path, content)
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
      this.app.workspace.setStatusBar('right', 'Excalidraw 保存失败')
      const detail = error instanceof Error ? error.message : String(error)
      this.showSaveError(`保存 Excalidraw 失败：${detail}`)
    }
  }

  isDirty(): boolean {
    return this.serializedScene !== null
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
    this.editorEl.style.display = 'none'
    this.messageEl.textContent = text
    this.messageEl.style.display = 'grid'
  }

  private hideMessage(): void {
    this.editorEl.style.display = 'block'
    this.messageEl.style.display = 'none'
  }
}

export function parseScene(content: string): ExcalidrawScene {
  const value: unknown = JSON.parse(content)
  if (!value || typeof value !== 'object') throw new Error('场景不是 JSON 对象')
  const scene = value as Partial<ExcalidrawScene>
  if (scene.type !== 'excalidraw' || !Array.isArray(scene.elements)) {
    throw new Error('不是有效的 Excalidraw 场景')
  }
  return {
    type: 'excalidraw',
    version: scene.version,
    source: scene.source,
    elements: scene.elements,
    appState: scene.appState,
    files: scene.files,
  }
}
