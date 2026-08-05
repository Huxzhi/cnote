import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SettingsRegistry } from '../src/settings/index.ts'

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
