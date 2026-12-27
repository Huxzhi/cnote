import assert from 'node:assert/strict'
import { globSync } from 'node:fs'
import { test } from 'node:test'
import { App } from '../src/App.ts'
import { PluginRegistry } from '../src/plugins/pluginRegistry.ts'
import { Plugin } from '../src/plugins/plugins.ts'
import { Workspace } from '../src/workspace/workspace.ts'
import { TestOpfsVault } from './support/opfs.ts'

class First extends Plugin {
  static manifest = { id: 'first', name: 'First', description: '' }
  onload() {}
}
class Second extends Plugin {
  static manifest = { id: 'second', name: 'Second', description: '' }
  onload() {}
}

test('plugin registrations are per App and freeze before startup', async () => {
  const first = new App(null, new TestOpfsVault())
  const second = new App(null, new TestOpfsVault())
  first.registerPlugin(First)
  second.registerPlugin(First)
  assert.throws(() => first.registerPlugin(First), /已注册/)
  await first.start({ workspace: new Workspace({ getItem: () => null, setItem() {} }) })
  assert.throws(() => first.registerPlugin(Second), /App.start/)
  await first.close()
  await second.close()
})

test('registration policy preserves order, classification and startup conditions', () => {
  const registry = new PluginRegistry()
  registry.register(Second, { core: true, order: 20, conditions: ['opfs'] })
  registry.register(First, { core: true, order: 10 })
  assert.deepEqual(registry.forCondition('opfs').corePlugins, [First, Second])
  assert.deepEqual(registry.forCondition('local').corePlugins, [First])
  assert.deepEqual(registry.forCondition('opfs').plugins, [])
  assert.throws(() => registry.register(First), /已注册/)
})

test('all bundled plugin entry points self-register and preserve existing loading policy', async () => {
  const registry = new PluginRegistry()
  const app = { registerPlugin: registry.register.bind(registry) } as unknown as App
  for (const path of [...globSync('src/plugins/**/plugin.ts')].sort()) {
    const entry = await import(new URL(`../${path.replaceAll('\\', '/')}`, import.meta.url).href)
    entry.default(app)
  }
  const opfs = registry.forCondition('opfs')
  assert.deepEqual(opfs.corePlugins.map(plugin => plugin.manifest.id), [
    'markdown-editor', 'recall', 'bases', 'canvas', 'backlinks', 'file-explorer',
    'image-viewer', 'pdf-viewer', 'search', 'excalidraw', 'templates', 'daily-notes', 'sync',
  ])
  assert.deepEqual(opfs.plugins.map(plugin => plugin.manifest.id), [
    'recent-files', 'calendar', 'tasks', 'projects', 'folder-notes', 'global-graph', 'tags',
  ])
  assert.equal(registry.forCondition('local').corePlugins.some(plugin => plugin.manifest.id === 'sync'), false)
})
