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
      (leaf) => new MarkdownView(leaf),
    )
  }
}
