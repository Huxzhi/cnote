import { isUserVaultPath } from '../vault/adapters/VaultAdapter.ts'
import {
  type ArchiveBaseState,
  type ArchiveEntry,
  ArchiveFormatError,
  type IncrementalArchiveSnapshot,
} from './cache/IncrementalArchive.ts'
import type { ListItem, TagReference, WikiLinkInfo } from './types.ts'

export interface StoredContentMetadata {
  contentHash: string
  frontmatter: Record<string, unknown>
  aliases: string[]
  links: WikiLinkInfo[]
  tags: string[]
  tagReferences: TagReference[]
  lists: ListItem[]
}

export interface StoredPathMetadata {
  path: string
  mtime: number
  size: number
  hash?: string
}

export function isStoredContentMetadata(
  value: unknown,
): value is StoredContentMetadata {
  return isRecord(value) &&
    isContentHash(value.contentHash) &&
    isRecord(value.frontmatter) &&
    isStringArray(value.aliases) &&
    Array.isArray(value.links) && value.links.every(isWikiLinkInfo) &&
    isStringArray(value.tags) &&
    Array.isArray(value.tagReferences) &&
    value.tagReferences.every(isTagReference) &&
    Array.isArray(value.lists) && value.lists.every(isListItem)
}

export function isStoredPathMetadata(
  value: unknown,
): value is StoredPathMetadata {
  return isRecord(value) &&
    isUserVaultPath(value.path) &&
    isNonNegativeNumber(value.mtime) &&
    isNonNegativeNumber(value.size) &&
    (value.hash === undefined || isContentHash(value.hash))
}

export function isMetadataArchiveEntry(entry: ArchiveEntry): boolean {
  return entry.collection === 'path'
    ? isStoredPathMetadata(entry.value) && entry.value.path === entry.key
    : entry.collection === 'metadata' &&
      isStoredContentMetadata(entry.value) &&
      entry.value.contentHash === entry.key
}

export function validatePathMetadataReferences(
  paths: ReadonlyMap<string, StoredPathMetadata>,
  metadata: ReadonlyMap<string, StoredContentMetadata>,
): void {
  for (const entry of paths.values())
    if (entry.hash && !metadata.has(entry.hash))
      throw new ArchiveFormatError(
        `Missing metadata for cached path: ${entry.path}`,
      )
}

export function replaceRecords<T>(
  current: Map<string, T>,
  next: ReadonlyMap<string, T>,
  record: ((key: string, operation: 'set' | 'remove') => void) | null,
): void {
  if (record) {
    for (const key of current.keys())
      if (!next.has(key)) record(key, 'remove')
    for (const [key, value] of next)
      if (!equalValue(current.get(key), value)) record(key, 'set')
  }
  current.clear()
  for (const [key, value] of next) current.set(key, value)
}

export function archiveBaseOf(
  snapshot: IncrementalArchiveSnapshot,
): ArchiveBaseState {
  return {
    headHash: snapshot.headHash,
    tipHash: snapshot.head.tipHash,
    checkpointHash: snapshot.head.checkpointHash,
    generation: snapshot.head.generation,
  }
}

export function archiveResult(snapshot: IncrementalArchiveSnapshot): {
  generation: number
  headHash: string
} {
  return {
    generation: snapshot.head.generation,
    headHash: snapshot.headHash,
  }
}

export function changeId(collection: string, key: string): string {
  return `${collection}\0${key}`
}

export function isMarkdownPath(path: string): boolean {
  return path.toLowerCase().endsWith('.md')
}

export function normalizeMetadataKey(value: string): string {
  return value.trim().replace(/\.md$/i, '').toLocaleLowerCase()
}

export function extractAliases(value: unknown): string[] {
  if (Array.isArray(value))
    return value.map(String).map((item) => item.trim()).filter(Boolean)
  if (typeof value === 'string')
    return value.split(',').map((item) => item.trim()).filter(Boolean)
  return []
}

export { hashText } from '../lib/hash.ts'

function isWikiLinkInfo(value: unknown): value is WikiLinkInfo {
  return isRecord(value) &&
    typeof value.target === 'string' &&
    (value.alias === undefined || typeof value.alias === 'string') &&
    (value.anchor === undefined || typeof value.anchor === 'string') &&
    isStringArray(value.headingPath) &&
    isStringArray(value.lineTags) &&
    isWikiLinkContext(value.context) &&
    Number.isInteger(value.from) &&
    Number.isInteger(value.to)
}

function isWikiLinkContext(value: unknown): boolean {
  return isRecord(value) &&
    (value.before === null || typeof value.before === 'string') &&
    typeof value.line === 'string' &&
    (value.after === null || typeof value.after === 'string')
}

function isTagReference(value: unknown): value is TagReference {
  return isRecord(value) &&
    typeof value.tag === 'string' &&
    value.source === 'inline' &&
    isWikiLinkContext(value.context) &&
    Number.isInteger(value.from) &&
    Number.isInteger(value.to)
}

function isListItem(value: unknown): value is ListItem {
  return isRecord(value) &&
    (value.kind === 'list' || value.kind === 'task' || value.kind === 'bujo') &&
    typeof value.text === 'string' &&
    typeof value.visual === 'string' &&
    Number.isInteger(value.line) &&
    Number.isInteger(value.lineCount) &&
    (value.heading === null || typeof value.heading === 'string') &&
    (value.parent === null || Number.isInteger(value.parent)) &&
    Array.isArray(value.children) && value.children.every(isListItem) &&
    typeof value.symbol === 'string' &&
    (value.signifier === null || typeof value.signifier === 'string') &&
    (value.status === null || typeof value.status === 'string') &&
    typeof value.checked === 'boolean' &&
    isStringRecord(value.fields) &&
    isStringArray(value.tags)
}

function equalValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (typeof left !== typeof right || left === null || right === null)
    return false
  if (Array.isArray(left) || Array.isArray(right))
    return Array.isArray(left) && Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => equalValue(value, right[index]))
  if (typeof left !== 'object' || typeof right !== 'object') return false
  const leftRecord = left as Record<string, unknown>
  const rightRecord = right as Record<string, unknown>
  const leftKeys = Object.keys(leftRecord).sort()
  const rightKeys = Object.keys(rightRecord).sort()
  return leftKeys.length === rightKeys.length &&
    leftKeys.every((key, index) =>
      key === rightKeys[index] && equalValue(leftRecord[key], rightRecord[key]))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) &&
    Object.values(value).every((item) => typeof item === 'string')
}

function isContentHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}
