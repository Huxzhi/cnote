import type { StorageLike } from '../workspace/model.ts'
import {
  DEFAULT_FILE_EXCLUDE_PATTERNS,
  normalizeFileExcludePatterns,
} from '../vault/config.ts'

export const VAULT_SETTINGS_STORAGE_KEY = 'cnote:settings'

export interface VaultSettings {
  fileExcludePatterns: string[]
}

export const DEFAULT_VAULT_SETTINGS: Readonly<VaultSettings> = {
  fileExcludePatterns: [...DEFAULT_FILE_EXCLUDE_PATTERNS],
}

export function readVaultSettings(storage: StorageLike): VaultSettings {
  try {
    const value = JSON.parse(
      storage.getItem(VAULT_SETTINGS_STORAGE_KEY) ?? 'null',
    ) as unknown
    if (!isRecord(value)) return cloneDefaults()
    return {
      fileExcludePatterns: Array.isArray(value.fileExcludePatterns)
        ? normalizeFileExcludePatterns(
            value.fileExcludePatterns.filter(
              (pattern): pattern is string => typeof pattern === 'string',
            ),
          )
        : [...DEFAULT_VAULT_SETTINGS.fileExcludePatterns],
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
    fileExcludePatterns: [...DEFAULT_VAULT_SETTINGS.fileExcludePatterns],
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
