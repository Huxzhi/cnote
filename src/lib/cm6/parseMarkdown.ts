import { markdown } from '@codemirror/lang-markdown'
import { GFM } from '@lezer/markdown'
import { matchCodeLanguage } from './codeLanguages.ts'
import { wikiEmbedParser, wikiLinkParser } from './wikiLinkParser.ts'
import { mathParser } from './mathParser.ts'
import { highlightParser } from './highlightParser.ts'

export {
  createMarkdownParser,
  markdownSyntaxExtension,
  parseFromState,
  parseMarkdown,
  type MarkdownParser,
  type ParseResult,
} from './parseMetadataMarkdown.ts'

// 只给交互式编辑器启用嵌套语言；Metadata Worker 不导入本模块，
// 因而不会把完整的代码语言目录打进后台脚本。
export const editorMarkdownSyntaxExtension = markdown({
  codeLanguages: matchCodeLanguage,
  extensions: [GFM, mathParser, highlightParser, wikiLinkParser, wikiEmbedParser],
})
