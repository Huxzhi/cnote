import type { TagReference } from '../../../metadata/types.ts'

export interface TaggableFile {
  path: string
  tags: readonly string[]
  tagReferences?: readonly TagReference[]
  frontmatter?: Record<string, unknown>
}

export interface TaggedFileResult {
  path: string
  tags: string[]
}

export function collectTaggedFiles(
  files: readonly TaggableFile[],
  rawTag: string,
): TaggedFileResult[] {
  const target = normalizeTag(rawTag)
  if (!target) return []
  return files
    .map((file) => ({
      path: file.path,
      tags: collectExplicitFileTags(file),
    }))
    .filter((file) => file.tags.some((tag) => tagMatches(tag, target)))
    .sort((left, right) => left.path.localeCompare(right.path))
}

/**
 * Dataview-style file.etags: only tags explicitly written in the note.
 * A nested tag such as project/work stays project/work and does not add project.
 */
export function collectExplicitFileTags(file: TaggableFile): string[] {
  const frontmatterTags = normalizeFrontmatterTags(file.frontmatter?.tags)
  const tags = [...file.tags, ...frontmatterTags]
    .map(normalizeTag)
    .filter(Boolean)
  return [...new Set(tags)].sort((left, right) => left.localeCompare(right))
}

/** @deprecated Prefer the explicit file.etags name in new consumers. */
export const collectFileTags = collectExplicitFileTags

export function normalizeTag(value: string): string {
  return value.trim().replace(/^#+/, '').replace(/^\/+|\/+$/g, '')
}

function normalizeFrontmatterTags(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String)
  if (typeof value !== 'string') return []
  return value.split(/[\s,]+/).filter(Boolean)
}

function tagMatches(tag: string, target: string): boolean {
  const normalizedTag = normalizeTag(tag).toLocaleLowerCase()
  const normalizedTarget = normalizeTag(target).toLocaleLowerCase()
  return (
    normalizedTag === normalizedTarget ||
    normalizedTag.startsWith(`${normalizedTarget}/`)
  )
}
