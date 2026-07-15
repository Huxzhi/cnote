import { Plugin } from '../../plugins.ts'
import { MarkdownView } from './editorView.ts'
import {
  createMarkdownParser,
  parseFromState,
  type MarkdownEditorApi,
} from '../../../metadata/parseMarkdown.ts'
// 核心插件：注册 Markdown 编辑视图。从 this.app 取依赖，自己完成注册。
export class MarkdownEditorPlugin extends Plugin {
  static manifest = {
    id: 'markdown-editor',
    name: 'Markdown 编辑器',
    description: '基于 CodeMirror 6 的 Markdown 编辑视图。',
  }

  onload(): void {
    const parser = createMarkdownParser()
    this.registerApi<MarkdownEditorApi>({
      parseMarkdown: (content) => parser.parse(content),
      parseFromState,
      createParser: createMarkdownParser,
    })
    this.registerView(
      'markdown',
      (leaf) => new MarkdownView(leaf, {
        getVault: () => this.app.getVault(),
        getFileMetas: () => this.app.metadataCache.getFileMetas(),
        resolveLink: (target) => this.app.metadataCache.resolveLink(target),
        workspace: this.app.workspace,
        onMetadataChanged: (cb) => {
          const unsubs = [
            this.app.metadataCache.on('changed', cb),
            this.app.metadataCache.on('deleted', cb),
            this.app.metadataCache.on('resolved', cb),
          ]
          return () => unsubs.forEach((unsub) => unsub())
        },
        onVaultChanged: (cb) => this.app.on('vault-changed', cb),
      }),
    )
  }
}
