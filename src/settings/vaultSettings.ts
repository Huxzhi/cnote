import type { StorageLike } from '../workspace/model.ts'
import {
  DEFAULT_INDEX_EXCLUDE_PATTERNS,
  normalizeIndexExcludePatterns,
} from '../vault/index/filters.ts'

export const VAULT_SETTINGS_STORAGE_KEY = 'cnote:settings'

export interface VaultSettings {
  indexExcludePatterns: string[]
}

export const DEFAULT_VAULT_SETTINGS: Readonly<VaultSettings> = {
  indexExcludePatterns: [...DEFAULT_INDEX_EXCLUDE_PATTERNS],
}

export function readVaultSettings(storage: StorageLike): VaultSettings {
  try {
    const value = JSON.parse(
      storage.getItem(VAULT_SETTINGS_STORAGE_KEY) ?? 'null',
    ) as unknown
    if (!isRecord(value)) return cloneDefaults()
    return {
      indexExcludePatterns: Array.isArray(value.indexExcludePatterns)
        ? normalizeIndexExcludePatterns(
            value.indexExcludePatterns.filter(
              (pattern): pattern is string => typeof pattern === 'string',
            ),
          )
        : [...DEFAULT_VAULT_SETTINGS.indexExcludePatterns],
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
    indexExcludePatterns: [...DEFAULT_VAULT_SETTINGS.indexExcludePatterns],
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
