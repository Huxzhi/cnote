import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SettingsRegistry } from '../src/settings/index.ts'
import {
  DEVICE_SETTINGS_STORAGE_KEY,
  readDeviceSettings,
  writeDeviceSettings,
} from '../src/settings/deviceSettings.ts'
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
    backgroundFileScanning: true,
    showBacklinksAtBottom: true,
    showSameTagFilesAtBottom: true,
  })

  writeDeviceSettings(
    {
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
      backgroundFileScanning: false,
      showBacklinksAtBottom: false,
      showSameTagFilesAtBottom: true,
    },
  )

  storage.setItem(DEVICE_SETTINGS_STORAGE_KEY, '{invalid')
  assert.equal(readDeviceSettings(storage).backgroundFileScanning, true)
})

test('missing related-page defaults migrate to enabled', () => {
  const storage = new MemoryStorage()
  storage.setItem(
    DEVICE_SETTINGS_STORAGE_KEY,
    JSON.stringify({ backgroundFileScanning: false }),
  )

  assert.deepEqual(readDeviceSettings(storage), {
    backgroundFileScanning: false,
    showBacklinksAtBottom: true,
    showSameTagFilesAtBottom: true,
  })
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
