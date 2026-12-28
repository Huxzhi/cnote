import type { StorageLike } from '../workspace/model.ts'

export const DEVICE_SETTINGS_STORAGE_KEY = 'cnote:device-settings'

export interface DeviceSettings {
  interfaceFont: string
  textFont: string
  backgroundFileScanning: boolean
  showBacklinksAtBottom: boolean
  showSameTagFilesAtBottom: boolean
}

export const DEFAULT_DEVICE_SETTINGS: Readonly<DeviceSettings> = {
  interfaceFont: '',
  textFont: '',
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
      interfaceFont: normalizeFontFamily(value.interfaceFont),
      textFont: normalizeFontFamily(value.textFont),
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

export function normalizeFontFamily(value: unknown): string {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) return ''
  return value.trim()
}

export function applyDeviceFonts(
  settings: DeviceSettings,
  style: CSSStyleDeclaration = document.documentElement.style,
): void {
  function setFamily(property: string, name: string): void {
    const family = normalizeFontFamily(name)
    if (!family) {
      style.removeProperty(property)
      return
    }
    // 逗号、引号和反斜杠都属于同一个字体名。
    style.setProperty(property, `${JSON.stringify(family)}, var(${property}-default)`)
  }
  setFamily('--font-interface', settings.interfaceFont)
  setFamily('--font-text', settings.textFont)
}

export function writeDeviceSettings(
  settings: DeviceSettings,
  storage: StorageLike | null = getBrowserStorage(),
): boolean {
  if (!storage) return false
  try {
    storage.setItem(DEVICE_SETTINGS_STORAGE_KEY, JSON.stringify(settings))
    return true
  } catch {
    return false
  }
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
