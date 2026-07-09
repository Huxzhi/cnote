import { Plugin } from '../plugins.ts';
import { createMarkdownEditorView } from '../views/editor.ts';

// 核心插件：注册 Markdown 编辑视图。从 this.app 取依赖，自己完成注册。
export class MarkdownEditorPlugin extends Plugin {
  static manifest = {
    id: 'markdown-editor',
    name: 'Markdown 编辑器',
    description: '基于 CodeMirror 6 的 Markdown 编辑视图。',
  };

  onload(): void {
    this.registerView(
      'markdown',
      createMarkdownEditorView({
        getVault: () => this.app.getVault(),
        workspace: this.app.workspace,
        onVaultChanged: (cb) => void this.app.on('vault-changed', cb),
      }),
    );
  }
}
