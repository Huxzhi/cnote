import type { WorkspaceLeaf } from '../../../workspace/runtime.ts'
import { Plugin } from '../../plugins.ts'
import {
  createRecallExtension,
  isRecallMode,
  withRecallMode,
} from './recallExtension.ts'

export class RecallPlugin extends Plugin {
  static manifest = {
    version: '1.0.0', apiVersion: 1, execution: 'host',
    permissions: ["metadata.read","vault.read","ui.views","ui.commands","editor.extension"],
    vaultPaths: ['**'],
    dependencies: { 'markdown-editor': '^1.0.0' },

    id: 'recall',
    name: 'Recall',
    description: '将双冒号概念卡和 Markdown 高亮转换为可翻转的回忆卡片。',
  }

  onload(): void {
    this.registerEditorExtension(
      'cards',
      createRecallExtension,
      { order: 300, scope: 'both' },
    )
    this.addCommand({
      id: 'toggle-mode',
      name: '切换当前笔记的回忆模式',
      checkCallback: (checking) => {
        const leaf = this.app.workspace.activeLeaf
        if (!leaf || leaf.getViewType() !== 'markdown') return false
        if (!checking) this.toggleRecallMode(leaf)
        return true
      },
    })
    this.register(
      this.app.workspace.on('tab-menu-mode', (menu, leaf) => {
        const viewState = leaf.getViewState()
        if (!viewState || viewState.type !== 'markdown') return
        menu.addItem((item) =>
          item
            .setTitle('回忆模式')
            .setChecked(isRecallMode(viewState.state))
            .onClick(() => this.toggleRecallMode(leaf)),
        )
      }),
    )
  }

  private toggleRecallMode(leaf: WorkspaceLeaf): void {
    const current = leaf.getViewState()
    if (!current || current.type !== 'markdown') return
    leaf.setViewState({
      ...current,
      state: withRecallMode(
        current.state,
        !isRecallMode(current.state),
      ),
    })
  }
}
