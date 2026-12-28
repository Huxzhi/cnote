import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SettingsRegistry } from '../src/settings/index.ts'
import {
  applyDeviceFonts,
  DEFAULT_DEVICE_SETTINGS,
  DEVICE_SETTINGS_STORAGE_KEY,
  readDeviceSettings,
  writeDeviceSettings,
} from '../src/settings/deviceSettings.ts'
import { fontFamilies } from '../src/settings/fontSettings.ts'
import type { StorageLike } from '../src/workspace/model.ts'
import {
  DEFAULT_VAULT_SETTINGS,
  readVaultSettings,
  VAULT_SETTINGS_STORAGE_KEY,
  writeVaultSettings,
} from '../src/settings/vaultSettings.ts'

class MemoryStorage implements StorageLike {
  private readonly values = new Map<string, string>()

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

test('SettingsRegistry registers unique tabs and removes them cleanly', () => {
  const registry = new SettingsRegistry()
  const changes = []
  registry.on('change', () => changes.push(registry.listSettingTabs().length))
  const tab = { id: 'sample', name: 'Sample', display() {}, hide() {} }

  const remove = registry.addSettingTab(tab)
  assert.deepEqual(registry.listSettingTabs(), [tab])
  assert.throws(() => registry.addSettingTab(tab))

  remove()
  remove()
  assert.deepEqual(registry.listSettingTabs(), [])
  assert.deepEqual(changes, [1, 0])
})

test('background file scanning is a browser-device setting', () => {
  const storage = new MemoryStorage()
  assert.deepEqual(readDeviceSettings(storage), {
    interfaceFont: '',
    textFont: '',
    backgroundFileScanning: true,
    showBacklinksAtBottom: true,
    showSameTagFilesAtBottom: true,
  })

  writeDeviceSettings(
    {
      ...DEFAULT_DEVICE_SETTINGS,
      backgroundFileScanning: false,
      showBacklinksAtBottom: false,
      showSameTagFilesAtBottom: true,
    },
    storage,
  )
  assert.equal(readDeviceSettings(storage).backgroundFileScanning, false)
  assert.deepEqual(
    JSON.parse(storage.getItem(DEVICE_SETTINGS_STORAGE_KEY)!),
    {
      interfaceFont: '',
      textFont: '',
      backgroundFileScanning: false,
      showBacklinksAtBottom: false,
      showSameTagFilesAtBottom: true,
    },
  )

  storage.setItem(DEVICE_SETTINGS_STORAGE_KEY, '{invalid')
  assert.equal(readDeviceSettings(storage).backgroundFileScanning, true)
})

test('older device settings keep default fonts and enable related pages', () => {
  const storage = new MemoryStorage()
  storage.setItem(
    DEVICE_SETTINGS_STORAGE_KEY,
    JSON.stringify({ backgroundFileScanning: false }),
  )

  assert.deepEqual(readDeviceSettings(storage), {
    interfaceFont: '',
    textFont: '',
    backgroundFileScanning: false,
    showBacklinksAtBottom: true,
    showSameTagFilesAtBottom: true,
  })
})

test('local font suggestions sort and deduplicate faces by family', () => {
  assert.deepEqual(fontFamilies([
    { family: '  Test UI ' },
    { family: 'Test Body' },
    { family: 'Test UI' },
    { family: ' ' },
  ]), ['Test Body', 'Test UI'])
  assert.deepEqual(fontFamilies([]), [])
})

test('font preferences round-trip locally and ignore invalid values', () => {
  const storage = new MemoryStorage()
  const settings = {
    ...DEFAULT_DEVICE_SETTINGS,
    interfaceFont: '苹方',
    textFont: 'Source Serif 4',
  }
  writeDeviceSettings(settings, storage)
  assert.deepEqual(readDeviceSettings(storage), settings)
  assert.equal(storage.getItem(VAULT_SETTINGS_STORAGE_KEY), null)
  storage.setItem(DEVICE_SETTINGS_STORAGE_KEY, JSON.stringify({
    interfaceFont: ['Arial'],
    textFont: 'bad\nname',
  }))
  assert.deepEqual(readDeviceSettings(storage), DEFAULT_DEVICE_SETTINGS)
})

test('each device font is a single quoted family and resets independently', () => {
  const values = new Map<string, string>()
  const style = {
    setProperty(name: string, value: string) { values.set(name, value) },
    removeProperty(name: string) { values.delete(name) },
  } as CSSStyleDeclaration
  const settings = {
    ...DEFAULT_DEVICE_SETTINGS,
    interfaceFont: 'UI, "Example"\\42',
    textFont: '笔记字体',
  }
  applyDeviceFonts(settings, style)
  assert.equal(values.get('--font-interface'), String.raw`"UI, \"Example\"\\42", var(--font-interface-default)`)
  applyDeviceFonts({ ...settings, interfaceFont: '' }, style)
  assert.equal(values.has('--font-interface'), false)
  assert.equal(values.get('--font-text'), '"笔记字体", var(--font-text-default)')
  applyDeviceFonts(DEFAULT_DEVICE_SETTINGS, style)
  assert.equal(values.size, 0)
})

test('file exclude rules are stored in the Vault settings snapshot', () => {
  const storage = new MemoryStorage()
  assert.deepEqual(readVaultSettings(storage), DEFAULT_VAULT_SETTINGS)

  writeVaultSettings(storage, {
    updateLinksOnRename: false,
    textHighlight: false,
    chineseBracketConversion: false,
    pasteLinkTitle: false,
    paragraphIndentSize: 2,
    linkPathFormat: 'short',
    fileExcludePatterns: ['node_modules', 'build', '*.tmp'],
    metadataCachePath: '.cnote/device-cache',
    dateIgnoredFolders: ['Templates'],
  })
  assert.deepEqual(readVaultSettings(storage), {
    updateLinksOnRename: false,
    textHighlight: false,
    chineseBracketConversion: false,
    pasteLinkTitle: false,
    paragraphIndentSize: 2,
    linkPathFormat: 'short',
    fileExcludePatterns: ['node_modules', 'build', '*.tmp'],
    metadataCachePath: '.cnote/device-cache',
    dateIgnoredFolders: ['Templates'],
  })
  assert.deepEqual(
    JSON.parse(storage.getItem(VAULT_SETTINGS_STORAGE_KEY)!),
    {
      fileExcludePatterns: ['node_modules', 'build', '*.tmp'],
      updateLinksOnRename: false,
    textHighlight: false,
    chineseBracketConversion: false,
    pasteLinkTitle: false,
    paragraphIndentSize: 2,
    linkPathFormat: 'short',
      metadataCachePath: '.cnote/device-cache',
    dateIgnoredFolders: ['Templates'],
    },
  )
})

test('metadata cache path stays inside .cnote', () => {
  const storage = new MemoryStorage()
  storage.setItem(VAULT_SETTINGS_STORAGE_KEY, JSON.stringify({
    fileExcludePatterns: [],
    metadataCachePath: '../outside',
  }))
  assert.deepEqual(readVaultSettings(storage).dateIgnoredFolders, [])
  assert.equal(readVaultSettings(storage).updateLinksOnRename, true)
  assert.equal(readVaultSettings(storage).textHighlight, true)
  assert.equal(readVaultSettings(storage).chineseBracketConversion, true)
  assert.equal(readVaultSettings(storage).pasteLinkTitle, true)
  assert.equal(readVaultSettings(storage).paragraphIndentSize, 4)
  assert.equal(readVaultSettings(storage).linkPathFormat, 'short')
  assert.equal(
    readVaultSettings(storage).metadataCachePath,
    DEFAULT_VAULT_SETTINGS.metadataCachePath,
  )
})

test('link path format accepts three choices and migrates missing or invalid values to short', () => {
  const storage = new MemoryStorage()
  for (const format of ['short', 'relative', 'absolute']) {
    storage.setItem(VAULT_SETTINGS_STORAGE_KEY, JSON.stringify({ linkPathFormat: format }))
    assert.equal(readVaultSettings(storage).linkPathFormat, format)
  }
  storage.setItem(VAULT_SETTINGS_STORAGE_KEY, JSON.stringify({ linkPathFormat: 'invalid' }))
  assert.equal(readVaultSettings(storage).linkPathFormat, 'short')
})
