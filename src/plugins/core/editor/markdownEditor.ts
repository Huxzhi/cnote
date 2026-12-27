import { Plugin } from '../../plugins.ts'
import type { WorkspaceLeaf } from '../../../workspace/runtime.ts'
import { MarkdownView } from './editorView.ts'
import {
  readMarkdownRelatedOptions,
  withMarkdownRelatedOption,
  type MarkdownRelatedOptions,
} from './relatedPages.ts'
import {
  MarkdownEditorExtensionRegistry,
  type MarkdownEditorApi,
} from './cm6/extensionRegistry.ts'
import { MarkdownEditorContextMenuRegistry } from './cm6/contextMenu.ts'
// 核心插件：注册 Markdown 编辑视图。从 this.app 取依赖，自己完成注册。
export class MarkdownEditorPlugin extends Plugin {
  static manifest = {
    version: '1.0.0', apiVersion: 1, execution: 'host',
    permissions: ["metadata.read","vault.read","ui.views","ui.commands","vault.write"],
    vaultPaths: ['**'],

    id: 'markdown-editor',
    name: 'Markdown 编辑器',
    description: '基于 CodeMirror 6 的 Markdown 编辑视图。',
  }
  private readonly extensions = new MarkdownEditorExtensionRegistry()
  private readonly contextMenu = new MarkdownEditorContextMenuRegistry()

  onload(): void {
    const api: MarkdownEditorApi = {
      registerExtension: (id, factory, options) =>
        this.extensions.registerExtension(id, factory, options),
      registerContextMenuCommand: (command) =>
        this.contextMenu.register(command),
    }
    this.registerApi(api)
    this.registerView(
      'markdown',
      (leaf) => new MarkdownView(leaf, this.extensions, this.contextMenu),
    )
    this.registerFileViewType('md', 'markdown')
    this.register(
      this.app.workspace.on('tab-menu', (menu, leaf) => {
        const viewState = leaf.getViewState()
        if (!viewState || viewState.type !== 'markdown') return
        const defaults = this.getDefaults()
        const options = readMarkdownRelatedOptions(viewState.state, defaults)
        menu.addSeparator()
        menu.addItem((item) =>
          item
            .setTitle('在底部显示正向和反向链接')
            .setChecked(options.showBacklinksAtBottom)
            .onClick(() =>
              this.setLeafOption(
                leaf,
                'showBacklinksAtBottom',
                !options.showBacklinksAtBottom,
              ),
            ),
        )
        menu.addItem((item) =>
          item
            .setTitle('在底部显示相同标签文章')
            .setChecked(options.showSameTagFilesAtBottom)
            .onClick(() =>
              this.setLeafOption(
                leaf,
                'showSameTagFilesAtBottom',
                !options.showSameTagFilesAtBottom,
              ),
            ),
        )
      }),
    )
  }

  private getDefaults(): MarkdownRelatedOptions {
    return {
      showBacklinksAtBottom:
        this.app.deviceSettings.showBacklinksAtBottom,
      showSameTagFilesAtBottom:
        this.app.deviceSettings.showSameTagFilesAtBottom,
    }
  }

  private setLeafOption(
    leaf: WorkspaceLeaf,
    key: keyof MarkdownRelatedOptions,
    enabled: boolean,
  ): void {
    const current = leaf.getViewState()
    if (!current || current.type !== 'markdown') return
    leaf.setViewState({
      ...current,
      state: withMarkdownRelatedOption(current.state, key, enabled),
    })
  }
}
