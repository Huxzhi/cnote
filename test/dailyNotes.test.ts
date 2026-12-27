import assert from 'node:assert/strict'
import { test } from 'node:test'
import { App } from '../src/App.ts'
import {
  DailyNotesPlugin,
  type DailyNotesApi,
} from '../src/plugins/core/daily-notes/dailyNotes.ts'
import { TemplatesPlugin } from '../src/plugins/core/templates/templates.ts'
import { TestOpfsVault } from './support/opfs.ts'

globalThis.document ??= {
  createElement: () => ({
    className: '',
    classList: { add() {}, toggle() {} },
    addEventListener() {},
    append() {},
    appendChild() {},
  }),
} as unknown as Document

test('DailyNotesPlugin creates, reuses, and opens date-based notes', async () => {
  const vault = new TestOpfsVault()
  const app = new App(null, vault)
  app.registerPlugin(TemplatesPlugin, { core: true, order: 10 })
  app.registerPlugin(DailyNotesPlugin, { core: true, order: 20 })
  await app.start()
  const workspace = app.workspace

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
