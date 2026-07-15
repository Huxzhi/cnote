import { Excalidraw, serializeAsJSON } from '@excalidraw/excalidraw'
import type { OrderedExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { AppState, BinaryFiles } from '@excalidraw/excalidraw/types'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { ItemView } from '../../components/ItemView.ts'
import { Notice } from '../../components/Notice.ts'
import type { Vault } from '../../vault/vault.ts'
import type { WorkspaceLeaf } from '../../workspace/workspace.ts'
import { parseExcalidrawDocument } from './excalidrawDocument.ts'

interface ExcalidrawLeafState {
  path: string
}

interface ExcalidrawScene {
  type: 'excalidraw'
  version?: number
  source?: string
  elements: readonly OrderedExcalidrawElement[]
  appState?: Partial<AppState>
  files?: BinaryFiles
}

export interface ExcalidrawContext {
  getVault(): Vault | null
  setStatus(text: string): void
}

export class ExcalidrawView extends ItemView {
  private readonly editorEl: HTMLElement
  private readonly messageEl: HTMLElement
  private readonly ctx: ExcalidrawContext
  private root: Root | null = null
  private path = ''
  private loadVersion = 0
  private saveTimer: number | null = null
  private serializedScene: string | null = null
  private saveErrorNotice: Notice | null = null
  private serializeDocument: (sceneJson: string) => string = (sceneJson) =>
    sceneJson

  constructor(leaf: WorkspaceLeaf, ctx: ExcalidrawContext) {
    super(leaf)
    this.ctx = ctx
    this.containerEl.className = 'workspace-view excalidraw-view'
    this.editorEl = document.createElement('div')
    this.editorEl.className = 'excalidraw-view__editor'
    this.messageEl = document.createElement('div')
    this.messageEl.className = 'excalidraw-view__message'
    this.containerEl.append(this.editorEl, this.messageEl)
  }

  getViewType(): string {
    return 'excalidraw'
  }

  setState(state: unknown): void {
    const path = (state as ExcalidrawLeafState | null)?.path
    if (typeof path !== 'string' || path === '') {
      this.showMessage('无效的 Excalidraw 文件路径')
      return
    }
    void this.load(path)
  }

  getState(): unknown {
    return { path: this.path }
  }

  onClose(): void {
    this.loadVersion++
    this.cancelSaveTimer()
    void this.save()
    this.root?.unmount()
    this.root = null
  }

  private async load(path: string): Promise<void> {
    const version = ++this.loadVersion
    this.cancelSaveTimer()
    await this.save()
    if (version !== this.loadVersion) return
    this.serializedScene = null
    this.path = path
    const vault = this.ctx.getVault()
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
      if (version === this.loadVersion) {
        const detail = error instanceof Error ? error.message : String(error)
        this.showMessage(`无法打开 Excalidraw 文件: ${detail}`)
      }
      return
    }
    if (version !== this.loadVersion) return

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
          if (version !== this.loadVersion) return
          this.serializedScene = serializeAsJSON(
            elements,
            appState,
            files,
            'local',
          )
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
    const sceneJson = this.serializedScene
    const path = this.path
    if (!sceneJson || path === '') return
    const vault = this.ctx.getVault()
    if (!vault) {
      this.showSaveError('保存 Excalidraw 失败：尚未打开文件夹')
      return
    }
    try {
      if (!(await vault.stat(path))) {
        this.showSaveError(`保存 Excalidraw 失败：文件不存在 ${path}`)
        return
      }
      this.serializedScene = null
      const content = this.serializeDocument(sceneJson)
      await vault.write(path, content)
      this.saveErrorNotice?.hide()
      this.saveErrorNotice = null
      const time = new Date().toLocaleTimeString('zh-CN', { hour12: false })
      this.ctx.setStatus(`Excalidraw 已保存 ${time}`)
    } catch (error) {
      // 保留未写入的场景，下次变更或关闭时再尝试。
      this.serializedScene ??= sceneJson
      this.ctx.setStatus('Excalidraw 保存失败')
      const detail = error instanceof Error ? error.message : String(error)
      this.showSaveError(`保存 Excalidraw 失败：${detail}`)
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
