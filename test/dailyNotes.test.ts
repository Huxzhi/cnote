import assert from 'node:assert/strict'
import { test } from 'node:test'
import { App } from '../src/App.ts'
import {
  DailyNotesPlugin,
  type DailyNotesApi,
} from '../src/plugins/core/daily-notes/dailyNotes.ts'
import { TemplatesPlugin } from '../src/plugins/core/templates/templates.ts'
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

test('DailyNotesPlugin creates, reuses, and opens date-based notes', async () => {
  const storage = new MemoryStorage()
  const workspace = new Workspace(storage)
  const vault = new TestOpfsVault()
  const app = new App(null, vault)
  await app.start({ workspace })
  const manager = new PluginManager(
    app,
    storage,
    [],
    [TemplatesPlugin, DailyNotesPlugin],
  )
  await manager.loadInitial()

  const api = app.getPluginApi<DailyNotesApi>('daily-notes')
  assert.ok(api)
  assert.equal(
    api.getDailyNotePath('2026-07-16'),
    'Daily Notes/2026/2026-07-16.md',
  )
  assert.equal(await api.findDailyNote('2026-07-16'), null)
  assert.equal(
    await api.createDailyNote('2026-07-16'),
    'Daily Notes/2026/2026-07-16.md',
  )
  assert.equal((await vault.stat('Daily Notes/2026'))?.kind, 'folder')
  assert.equal(await vault.read('Daily Notes/2026/2026-07-16.md'), '')

  await vault.write('Daily Notes/2026/2026-07-16.md', 'existing')
  assert.equal(
    await api.createDailyNote('2026-07-16'),
    'Daily Notes/2026/2026-07-16.md',
  )
  assert.equal(await vault.read('Daily Notes/2026/2026-07-16.md'), 'existing')

  await api.openDailyNote('2026-07-16')
  assert.deepEqual(workspace.activeLeaf?.getViewData(), {
    path: 'Daily Notes/2026/2026-07-16.md',
  })
  await assert.rejects(api.createDailyNote('2026-02-30'))
})
