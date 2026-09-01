import {
  createMarkdownParser,
  type MarkdownParser,
} from '../lib/cm6/parseMetadataMarkdown.ts'
import {
  extractAliases,
  type StoredContentMetadata,
} from './metadataCacheData.ts'
import { parseFrontmatter } from './parseFrontmatter.ts'

/** Pure content parsing shared by the main thread and the metadata Worker. */
export interface MetadataContentParser {
  parse(content: string, contentHash: string): StoredContentMetadata
}

export function createMetadataContentParser(): MetadataContentParser {
  return metadataContentParser(createMarkdownParser())
}

function metadataContentParser(
  markdownParser: MarkdownParser,
): MetadataContentParser {
  return {
    parse(content, contentHash) {
      const { frontmatter } = parseFrontmatter(content)
      const parsed = markdownParser.parse(content)
      return {
        contentHash,
        frontmatter,
        aliases: extractAliases(frontmatter.aliases),
        links: parsed.outLinks,
        tags: parsed.inlineTags,
        tagReferences: parsed.tagReferences,
        lists: parsed.lists,
      }
    },
  }
}
