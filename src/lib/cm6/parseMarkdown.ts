import { markdown } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import { GFM } from '@lezer/markdown'
import type {
  ListItem,
  TagReference,
  WikiLinkInfo,
} from '../../metadata/types.ts'
import { inlineTagsField } from '../../plugins/core/tags/cm6/inlineTagsField.ts'
import { listsField } from './listsField.ts'
import { outLinksField } from './outLinksField.ts'
import {
  wikiEmbedParser,
  wikiLinkParser,
} from './wikiLinkParser.ts'
import { matchCodeLanguage } from './codeLanguages.ts'

export interface ParseResult {
  outLinks: WikiLinkInfo[]
  inlineTags: string[]
  tagReferences: TagReference[]
  lists: ListItem[]
}

export interface MarkdownParser {
  parse(content: string): ParseResult
}

export const markdownSyntaxExtension = markdown({
  extensions: [GFM, wikiLinkParser, wikiEmbedParser],
})

// 只给交互式编辑器启用嵌套语言。MetadataCache 使用上面的轻量版本，
// 扫描整个 Vault 时不会因为代码块而下载语言解析器。
export const editorMarkdownSyntaxExtension = markdown({
  codeLanguages: matchCodeLanguage,
  extensions: [GFM, wikiLinkParser, wikiEmbedParser],
})

const EXTENSIONS = [
  markdownSyntaxExtension,
  outLinksField,
  inlineTagsField,
  listsField,
]

// 从一个已含 outLinksField/inlineTagsField/listsField 的 EditorState 抽取结果。
// 供活跃编辑器复用（避免重新解析整篇）。
export function parseFromState(state: EditorState): ParseResult {
  return extractResult(state)
}
/** 把 [[]] 内原始目标切成 base 与 anchor（只在第一个 # 处切，空 anchor 视为无）。 */
function splitWikiTarget(raw: string): { base: string; anchor?: string } {
  const i = raw.indexOf('#')
  if (i < 0) return { base: raw }
  const base = raw.slice(0, i)
  const anchor = raw.slice(i + 1)
  return anchor ? { base, anchor } : { base }
}

function lineContext(
  state: EditorState,
  offset: number,
): WikiLinkInfo['context'] {
  const current = state.doc.lineAt(offset)
  return {
    before: current.number > 1
      ? state.doc.line(current.number - 1).text
      : null,
    line: current.text,
    after: current.number < state.doc.lines
      ? state.doc.line(current.number + 1).text
      : null,
  }
}

function extractResult(state: EditorState): ParseResult {
  const tagMatches = state.field(inlineTagsField, false) ?? []
  const lineOfTag = new Map<number, string[]>()
  for (const t of tagMatches) {
    const ln = state.doc.lineAt(t.from).number
    const arr = lineOfTag.get(ln) ?? []
    arr.push(t.tag)
    lineOfTag.set(ln, arr)
  }

  const outLinks: WikiLinkInfo[] = (state
    .field(outLinksField, false) ?? [])
    .filter((l) => l.type === 'wiki')
    .map((l) => {
      const { base, anchor } = splitWikiTarget(l.target)
      const target = base.endsWith('.md') ? base : `${base}.md`
      const ln = l.from != null ? state.doc.lineAt(l.from).number : -1
      return {
        target,
        alias: l.alias,
        anchor,
        headingPath: l.headingPath ?? [],
        lineTags: lineOfTag.get(ln) ?? [],
        context: lineContext(state, l.from ?? 0),
        from: l.from ?? 0,
        to: l.to ?? 0,
      }
    })

  return {
    outLinks,
    inlineTags: tagMatches.map((match) => match.tag),
    tagReferences: tagMatches.map((match) => ({
      tag: match.tag,
      source: 'inline',
      context: lineContext(state, match.from),
      from: match.from,
      to: match.to,
    })),
    lists: state.field(listsField, false) ?? [],
  }
}

// One-shot parse — creates a fresh EditorState each call.
export function parseMarkdown(content: string): ParseResult {
  return extractResult(
    EditorState.create({ doc: content, extensions: EXTENSIONS }),
  )
}

// Reusable parser — initialises extensions once, replaces doc via transaction.
// Create at the start of a batch, call parse() per file, discard when done.
export function createMarkdownParser(): MarkdownParser {
  let state = EditorState.create({ doc: '', extensions: EXTENSIONS })
  return {
    parse(content: string): ParseResult {
      state = state.update({
        changes: { from: 0, to: state.doc.length, insert: content },
      }).state
      return extractResult(state)
    },
  }
}
