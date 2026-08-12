import type { StorageLike } from '../workspace/workspace.ts'

export const DEVICE_SETTINGS_STORAGE_KEY = 'cnote:device-settings'

export interface DeviceSettings {
  backgroundFileScanning: boolean
  showBacklinksAtBottom: boolean
  showSameTagFilesAtBottom: boolean
}

export const DEFAULT_DEVICE_SETTINGS: Readonly<DeviceSettings> = {
  backgroundFileScanning: true,
  showBacklinksAtBottom: true,
  showSameTagFilesAtBottom: true,
}

export function readDeviceSettings(
  storage: StorageLike | null = getBrowserStorage(),
): DeviceSettings {
  if (!storage) return { ...DEFAULT_DEVICE_SETTINGS }
  try {
    const value = JSON.parse(
      storage.getItem(DEVICE_SETTINGS_STORAGE_KEY) ?? 'null',
    ) as unknown
    if (!isRecord(value)) return { ...DEFAULT_DEVICE_SETTINGS }
    return {
      backgroundFileScanning:
        typeof value.backgroundFileScanning === 'boolean'
          ? value.backgroundFileScanning
          : DEFAULT_DEVICE_SETTINGS.backgroundFileScanning,
      showBacklinksAtBottom:
        typeof value.showBacklinksAtBottom === 'boolean'
          ? value.showBacklinksAtBottom
          : DEFAULT_DEVICE_SETTINGS.showBacklinksAtBottom,
      showSameTagFilesAtBottom:
        typeof value.showSameTagFilesAtBottom === 'boolean'
          ? value.showSameTagFilesAtBottom
          : DEFAULT_DEVICE_SETTINGS.showSameTagFilesAtBottom,
    }
  } catch {
    return { ...DEFAULT_DEVICE_SETTINGS }
  }
}

export function writeDeviceSettings(
  settings: DeviceSettings,
  storage: StorageLike | null = getBrowserStorage(),
): void {
  storage?.setItem(DEVICE_SETTINGS_STORAGE_KEY, JSON.stringify(settings))
}

function getBrowserStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
