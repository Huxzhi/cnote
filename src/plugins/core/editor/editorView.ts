import { syntaxHighlighting } from '@codemirror/language'
import { EditorView, basicSetup } from 'codemirror'
import { ItemView } from '../../../components/ItemView.ts'
import { Notice } from '../../../components/Notice.ts'
import type { LinkResolution } from '../../../metadata/metadataCache.ts'
import type { FileMeta } from '../../../metadata/types.ts'
import type { Vault } from '../../../vault/vault.ts'
import type { Workspace, WorkspaceLeaf } from '../../../workspace/workspace.ts'
import { darkHighlightStyle, darkTheme } from './cm6/cmTheme.ts'
import { createEditorCompletion } from './cm6/editorCompletion.ts'
import {
  createEmbedPreviewPlugin,
  embedTheme,
  refreshEmbedPreviews,
} from './cm6/embedExtension.ts'
import { frontmatterField } from './cm6/frontmatterField.ts'
import { headingsField } from './cm6/headingsField.ts'
import { inlineTagDecoField, inlineTagsField } from './cm6/inlineTagsField.ts'
import { createLivePreviewExtension } from './cm6/livePreviewExtension.ts'
import { outLinksField } from './cm6/outLinksField.ts'
import { markdownSyntaxExtension } from '../../../metadata/parseMarkdown.ts'

export interface EditorContext {
  getVault(): Vault | null
  getFileMetas(): Record<string, FileMeta>
  resolveLink(target: string): LinkResolution
  workspace: Workspace
  onMetadataChanged(cb: () => void): () => void
  /** vault 打开/切换后通知（用于恢复布局时 vault 迟到的场景） */
  onVaultChanged(cb: () => void): () => void
}

interface MarkdownLeafState {
  path: string
}

// Markdown 编辑视图：CodeMirror 6 + 防抖自动保存。
// 内容只存在 vault 里，工作区持久化的 leaf state 仅存 { path }。
export class MarkdownView extends ItemView {
  private getStateHandler: () => unknown = () => null
  private setStateHandler: (state: unknown) => void = () => {}
  private closeHandler: () => void = () => {}
  private saveHandler: () => Promise<void> = async () => {}
  private cancelSaveHandler: () => void = () => {}

  constructor(leaf: WorkspaceLeaf, ctx: EditorContext) {
    super(leaf)
    this.containerEl.className = 'workspace-view markdown-editor'
    const el = this.containerEl
    const message = document.createElement('div')
    message.className = 'markdown-editor__message'
    el.appendChild(message)

    let path = ''
    let cm: EditorView | null = null
    let saveTimer: number | null = null
    let loadVersion = 0
    let saveErrorNotice: Notice | null = null
    const unwatchMetadata = ctx.onMetadataChanged(() => {
      cm?.dispatch({ effects: refreshEmbedPreviews.of(undefined) })
    })

    function showMessage(text: string): void {
      message.textContent = text
      message.style.display = 'block'
    }

    async function save(): Promise<void> {
      if (!cm || path === '') return
      const vault = ctx.getVault()
      if (!vault) {
        showSaveError('保存失败：尚未打开文件夹')
        return
      }
      try {
        // 不用 write() 复活被删除的文件，但要告知用户。
        if (!(await vault.stat(path))) {
          showSaveError(`保存失败：文件不存在 ${path}`)
          return
        }
        await vault.write(path, cm.state.doc.toString())
        saveErrorNotice?.hide()
        saveErrorNotice = null
        const now = new Date()
        ctx.workspace.setStatusBar(
          'right',
          `已保存 ${now.toLocaleTimeString('zh-CN', { hour12: false })}`,
        )
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        showSaveError(`保存失败：${detail}`)
      }
    }

    function showSaveError(message: string): void {
      if (saveErrorNotice?.isShown()) {
        saveErrorNotice.setMessage(message).setDuration(5000)
      } else {
        saveErrorNotice = new Notice(message)
      }
    }

    function armSave(): void {
      if (saveTimer !== null) clearTimeout(saveTimer)
      saveTimer = window.setTimeout(() => {
        saveTimer = null
        void save()
      }, 1500)
    }

    function cancelPendingSave(): void {
      if (saveTimer !== null) {
        clearTimeout(saveTimer)
        saveTimer = null
      }
    }

    async function load(target: string): Promise<void> {
      path = target
      const version = ++loadVersion
      const vault = ctx.getVault()
      if (!vault) {
        showMessage('尚未打开文件夹')
        return
      }
      let content: string
      try {
        content = await vault.read(target)
      } catch {
        if (version === loadVersion) showMessage(`文件不存在: ${target}`)
        return
      }
      if (version !== loadVersion) return
      message.style.display = 'none'
      if (!cm) {
        cm = new EditorView({
          doc: content,
          selection: { anchor: content.length },
          extensions: [
            basicSetup,
            [
              markdownSyntaxExtension,
              syntaxHighlighting(darkHighlightStyle),
              darkTheme,
              frontmatterField,
              inlineTagsField,
              inlineTagDecoField,
              headingsField,
              outLinksField,
              createLivePreviewExtension(
                ctx.resolveLink,
                async (path) => {
                  await ctx.workspace.openLinkText(path)
                },
              ),
              createEmbedPreviewPlugin({
                getVault: () => ctx.getVault(),
                resolveLink: (target) => ctx.resolveLink(target),
              }),
              embedTheme,
              createEditorCompletion(() => ctx.getFileMetas()),
              EditorView.lineWrapping,
            ],
            EditorView.updateListener.of((update) => {
              if (update.docChanged) armSave()
            }),
          ],
          parent: el,
        })
      } else {
        cm.dispatch({
          changes: { from: 0, to: cm.state.doc.length, insert: content },
          selection: { anchor: content.length },
          scrollIntoView: true,
        })
        cancelPendingSave() // 载入不算编辑
      }
    }

    const unwatchVault = ctx.onVaultChanged(() => {
      // 恢复布局时 vault 可能迟到；就绪后补一次加载
      if (!cm && path !== '') void load(path)
    })

    this.setStateHandler = (state: unknown) => {
      const s = state as MarkdownLeafState | null
      if (s && typeof s.path === 'string' && s.path !== '') void load(s.path)
      else showMessage('无效的文件路径')
    }
    this.getStateHandler = () => ({ path })
    this.saveHandler = save
    this.cancelSaveHandler = cancelPendingSave
    this.closeHandler = () => {
      unwatchMetadata()
      unwatchVault()
      if (saveTimer !== null) {
        cancelPendingSave()
        void save() // 有未落盘的编辑才冲刷
      }
      cm?.destroy()
    }
  }

  getViewType(): string {
    return 'markdown'
  }

  setState(state: unknown): void {
    this.setStateHandler(state)
  }

  getState(): unknown {
    return this.getStateHandler()
  }

  async save(): Promise<void> {
    this.cancelSaveHandler()
    await this.saveHandler()
  }

  onClose(): void {
    this.closeHandler()
  }
}
