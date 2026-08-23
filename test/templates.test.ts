import assert from 'node:assert/strict'
import { test } from 'node:test'
import { App } from '../src/App.ts'
import {
  renderTemplate,
  TemplatesPlugin,
  type TemplatesApi,
} from '../src/plugins/core/templates/templates.ts'
import { PluginManager } from '../src/plugins/plugins.ts'
import { TestOpfsVault } from './support/opfs.ts'
import { Workspace } from '../src/workspace/workspace.ts'

globalThis.document ??= {
  createElement: () => ({
    className: '',
    classList: { add() {}, toggle() {} },
    addEventListener() {},
    append() {},
    appendChild() {},
  }),
} as unknown as Document

class MemoryStorage {
  private readonly store = new Map<string, string>()
  getItem(key: string): string | null { return this.store.get(key) ?? null }
  setItem(key: string, value: string): void { this.store.set(key, value) }
}

test('renderTemplate supports Obsidian-style built-ins and custom variables', () => {
  const date = new Date(2026, 6, 16, 9, 5, 7)
  assert.equal(
    renderTemplate(
      '{{title}} {{date}} {{date:YYYY/MM/DD}} {{time}} {{time:HH:mm:ss}} {{project}} {{unknown}}',
      { title: 'Daily', date, variables: { project: 'cnote' } },
    ),
    'Daily 2026-07-16 2026/07/16 09:05 09:05:07 cnote {{unknown}}',
  )
})

test('TemplatesPlugin exposes a core API that lists, reads, and renders templates', async () => {
  const storage = new MemoryStorage()
  const app = new App(null, new TestOpfsVault({
    'Templates/daily.md': '# {{title}}\n{{date}}',
    'Templates/nested/meeting.md': '{{topic}}',
    'Templates/ignore.txt': 'ignore',
    'Templates/.hidden/secret.md': 'ignore',
  }))
  await app.start({ workspace: new Workspace(storage) })
  const manager = new PluginManager(app, storage, [], [TemplatesPlugin])
  await manager.loadInitial()

  const api = app.getPluginApi<TemplatesApi>('templates')
  assert.ok(api)
  assert.deepEqual(await api.listTemplates(), [
    { path: 'daily.md', name: 'daily' },
    { path: 'nested/meeting.md', name: 'meeting' },
  ])
  assert.equal(await api.readTemplate('daily.md'), '# {{title}}\n{{date}}')
  assert.equal(
    await api.renderTemplate('nested/meeting.md', { variables: { topic: 'API' } }),
    'API',
  )
  await assert.rejects(api.readTemplate('../outside.md'))
})
