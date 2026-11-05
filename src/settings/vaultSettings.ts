import type { WikiLinkPathFormat } from '../metadata/wikiLinkPath.ts'
import type { StorageLike } from '../workspace/model.ts'
import { normalizeDateIgnoredFolders } from './managedDates.ts'
import {
  DEFAULT_FILE_EXCLUDE_PATTERNS,
  normalizeFileExcludePatterns,
} from '../vault/config.ts'

export const VAULT_SETTINGS_STORAGE_KEY = 'cnote:settings'

export interface VaultSettings {
  linkPathFormat: WikiLinkPathFormat
  paragraphIndentSize: 0 | 2 | 4
  pasteLinkTitle: boolean
  chineseBracketConversion: boolean
  textHighlight: boolean
  updateLinksOnRename: boolean
  dateIgnoredFolders: string[]
  fileExcludePatterns: string[]
  metadataCachePath: string
}

export const DEFAULT_VAULT_SETTINGS: Readonly<VaultSettings> = {
  linkPathFormat: 'short',
  paragraphIndentSize: 4,
  pasteLinkTitle: true,
  chineseBracketConversion: true,
  textHighlight: true,
  updateLinksOnRename: true,
  dateIgnoredFolders: [],
  fileExcludePatterns: [...DEFAULT_FILE_EXCLUDE_PATTERNS],
  metadataCachePath: '.cnote/metadataCache',
}

export function readVaultSettings(storage: StorageLike): VaultSettings {
  try {
    const value = JSON.parse(
      storage.getItem(VAULT_SETTINGS_STORAGE_KEY) ?? 'null',
    ) as unknown
    if (!isRecord(value)) return cloneDefaults()
    return {
      linkPathFormat: value.linkPathFormat === 'relative' || value.linkPathFormat === 'absolute' ? value.linkPathFormat : 'short',
      paragraphIndentSize: value.paragraphIndentSize === 0 || value.paragraphIndentSize === 2 ? value.paragraphIndentSize : 4,
      pasteLinkTitle: typeof value.pasteLinkTitle === 'boolean' ? value.pasteLinkTitle : true,
      chineseBracketConversion: typeof value.chineseBracketConversion === 'boolean' ? value.chineseBracketConversion : true,
      textHighlight: typeof value.textHighlight === 'boolean' ? value.textHighlight : true,
      updateLinksOnRename: typeof value.updateLinksOnRename === 'boolean' ? value.updateLinksOnRename : true,
      dateIgnoredFolders: normalizeDateIgnoredFolders(value.dateIgnoredFolders),
      fileExcludePatterns: Array.isArray(value.fileExcludePatterns)
        ? normalizeFileExcludePatterns(
            value.fileExcludePatterns.filter(
              (pattern): pattern is string => typeof pattern === 'string',
            ),
          )
        : [...DEFAULT_VAULT_SETTINGS.fileExcludePatterns],
      metadataCachePath: normalizeMetadataCachePath(value.metadataCachePath),
    }
  } catch {
    return cloneDefaults()
  }
}

export function writeVaultSettings(
  storage: StorageLike,
  settings: VaultSettings,
): void {
  storage.setItem(VAULT_SETTINGS_STORAGE_KEY, JSON.stringify(settings))
}

function cloneDefaults(): VaultSettings {
  return {
    linkPathFormat: 'short',
    paragraphIndentSize: 4,
    pasteLinkTitle: true,
    chineseBracketConversion: true,
    textHighlight: true,
    updateLinksOnRename: true,
    dateIgnoredFolders: [],
    fileExcludePatterns: [...DEFAULT_VAULT_SETTINGS.fileExcludePatterns],
    metadataCachePath: DEFAULT_VAULT_SETTINGS.metadataCachePath,
  }
}

export function normalizeMetadataCachePath(value: unknown): string {
  if (typeof value !== 'string')
    return DEFAULT_VAULT_SETTINGS.metadataCachePath
  const normalized = value.trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
  const segments = normalized.split('/')
  if (
    segments.length < 2 ||
    segments[0] !== '.cnote' ||
    segments.some((segment) => !segment || segment === '.' || segment === '..')
  ) return DEFAULT_VAULT_SETTINGS.metadataCachePath
  return normalized
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
