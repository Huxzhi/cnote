import { markdown } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import { GFM } from '@lezer/markdown'
import type {
  ListItem,
  TagReference,
  WikiLinkInfo,
} from '../../metadata/types.ts'
import { inlineTagsField } from './inlineTagsField.ts'
import { listsField } from './listsField.ts'
import { outLinksField } from './outLinksField.ts'
import { wikiEmbedParser, wikiLinkParser } from './wikiLinkParser.ts'
import { mathParser } from './mathParser.ts'
import { highlightParser } from './highlightParser.ts'

export interface ParseResult {
  outLinks: WikiLinkInfo[]
  inlineTags: string[]
  tagReferences: TagReference[]
  lists: ListItem[]
}

export interface MarkdownParser {
  parse(content: string): ParseResult
}

/** Lightweight syntax used by MetadataCache and its Worker. */
export const markdownSyntaxExtension = markdown({
  extensions: [GFM, mathParser, highlightParser, wikiLinkParser, wikiEmbedParser],
})

const EXTENSIONS = [
  markdownSyntaxExtension,
  outLinksField,
  inlineTagsField,
  listsField,
]

/** Extracts metadata from an editor state that already owns the fields. */
export function parseFromState(state: EditorState): ParseResult {
  return extractResult(state)
}

/** One-shot parser used by tests and isolated calls. */
export function parseMarkdown(content: string): ParseResult {
  return extractResult(
    EditorState.create({ doc: content, extensions: EXTENSIONS }),
  )
}

/** Reuses one EditorState across a background batch. */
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
  for (const tag of tagMatches) {
    const line = state.doc.lineAt(tag.from).number
    const tags = lineOfTag.get(line) ?? []
    tags.push(tag.tag)
    lineOfTag.set(line, tags)
  }

  const outLinks: WikiLinkInfo[] = (state
    .field(outLinksField, false) ?? [])
    .filter((link) => link.type === 'wiki')
    .map((link) => {
      const { base, anchor } = splitWikiTarget(link.target)
      const target = base.endsWith('.md') ? base : `${base}.md`
      const line = link.from != null
        ? state.doc.lineAt(link.from).number
        : -1
      return {
        target,
        alias: link.alias,
        anchor,
        headingPath: link.headingPath ?? [],
        lineTags: lineOfTag.get(line) ?? [],
        context: lineContext(state, link.from ?? 0),
        from: link.from ?? 0,
        to: link.to ?? 0,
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
