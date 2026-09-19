import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Compartment, EditorState, StateField } from '@codemirror/state'
import { App } from '../src/App.ts'
import { TestOpfsVault } from './support/opfs.ts'
import {
  MarkdownEditorExtensionRegistry,
  refreshMarkdownEditorExtensions,
  type MarkdownEditorApi,
  type MarkdownEditorExtensionContext,
} from '../src/plugins/core/editor/cm6/extensionRegistry.ts'
import { MarkdownEditorPlugin } from '../src/plugins/core/editor/markdownEditor.ts'
import { MarkdownEditorContextMenuRegistry } from '../src/plugins/core/editor/cm6/contextMenu.ts'
import { Plugin, PluginManager } from '../src/plugins/plugins.ts'
import { Workspace } from '../src/workspace/workspace.ts'

class MemoryStorage {
  private readonly values = new Map<string, string>()
  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

function context(
  scope: MarkdownEditorExtensionContext['scope'],
): MarkdownEditorExtensionContext {
  return {
    app: {} as MarkdownEditorExtensionContext['app'],
    leaf: {} as MarkdownEditorExtensionContext['leaf'],
    scope,
    previewOnly: scope === 'embed',
    sourcePath: () => 'note.md',
    getViewState: () => ({ path: 'note.md' }),
    openFile() {},
    resolveLink: () => ({ kind: 'missing' }),
  }
}

test('CM6 registry orders extensions and filters main/embed scopes', () => {
  const registry = new MarkdownEditorExtensionRegistry()
  registry.registerExtension('last', () => [], { order: 20 })
  registry.registerExtension('embed', () => [], {
    order: 5,
    scope: 'embed',
  })
  registry.registerExtension('main', () => [], {
    order: 10,
    scope: 'main',
  })

  assert.deepEqual(
    registry.listExtensions('main').map((item) => item.id),
    ['main', 'last'],
  )
  assert.deepEqual(
    registry.listExtensions('embed').map((item) => item.id),
    ['embed', 'last'],
  )
})

test('CM6 registry rejects duplicate ids and unregisters idempotently', () => {
  const registry = new MarkdownEditorExtensionRegistry()
  let changes = 0
  registry.onChange(() => changes++)
  const unregister = registry.registerExtension('sample', () => [])

  assert.throws(
    () => registry.registerExtension('sample', () => []),
    /already registered/,
  )
  unregister()
  unregister()

  assert.equal(changes, 2)
  assert.deepEqual(registry.listExtensions(), [])
})

test('editor context menu registry orders commands and unregisters safely', () => {
  const registry = new MarkdownEditorContextMenuRegistry()
  registry.register({ id: 'later', name: 'Later', order: 20, run() {} })
  const unregister = registry.register({
    id: 'first',
    name: 'First',
    order: 10,
    section: 'format',
    run() {},
  })

  assert.deepEqual(registry.list().map((command) => command.id), [
    'first',
    'later',
  ])
  assert.throws(
    () => registry.register({ id: 'first', name: 'Duplicate', run() {} }),
    /already registered/,
  )
  unregister()
  unregister()
  assert.deepEqual(registry.list().map((command) => command.id), ['later'])
})

test('registered extensions can be reconfigured in an existing CM6 state', () => {
  const registry = new MarkdownEditorExtensionRegistry()
  const slot = new Compartment()
  const registeredField = StateField.define({ create: () => 'ready', update: (v) => v })
  let state = EditorState.create({
    extensions: [slot.of(registry.createExtensions(context('main')))],
  })
  assert.equal(state.field(registeredField, false), undefined)

  const unregister = registry.registerExtension(
    'runtime',
    () => registeredField,
    { scope: 'main' },
  )
  state = state.update({
    effects: slot.reconfigure(registry.createExtensions(context('main'))),
  }).state
  assert.equal(state.field(registeredField), 'ready')

  unregister()
  state = state.update({
    effects: slot.reconfigure(registry.createExtensions(context('main'))),
  }).state
  assert.equal(state.field(registeredField, false), undefined)
})

test('registered extensions receive external-data refresh effects without reconfiguration', () => {
  const registry = new MarkdownEditorExtensionRegistry()
  const refreshingField = StateField.define({
    create: () => 0,
    update: (value, transaction) =>
      transaction.effects.some((effect) =>
        effect.is(refreshMarkdownEditorExtensions),
      )
        ? value + 1
        : value,
  })
  registry.registerExtension('refreshing', () => refreshingField)
  let state = EditorState.create({
    extensions: registry.createExtensions(context('main')),
  })

  state = state.update({
    effects: refreshMarkdownEditorExtensions.of(undefined),
  }).state

  assert.equal(state.field(refreshingField), 1)
})

test('Plugin registration helper unregisters CM6 extensions on disable', async () => {
  class FeaturePlugin extends Plugin {
    static manifest = { id: 'feature', name: 'Feature', description: '' }
    onload(): void {
      this.registerEditorExtension('sample', () => [])
      this.registerEditorContextMenuCommand({
        id: 'inspect',
        name: 'Inspect',
        run() {},
      })
    }
  }

  const workspace = new Workspace(new MemoryStorage())
  const app = new App(null, new TestOpfsVault())
  await app.start({ workspace })
  const manager = new PluginManager(
    app,
    new MemoryStorage(),
    [FeaturePlugin],
    [MarkdownEditorPlugin],
  )
  await manager.loadInitial()
  const editor = app.getPluginApi<MarkdownEditorApi>('markdown-editor')!
  assert.throws(
    () => editor.registerExtension('feature:sample', () => []),
    /already registered/,
  )
  assert.throws(
    () => editor.registerContextMenuCommand({
      id: 'feature:inspect',
      name: 'Inspect',
      run() {},
    }),
    /already registered/,
  )

  await manager.disable('feature')
  const unregister = editor.registerExtension('feature:sample', () => [])
  unregister()
  const unregisterMenu = editor.registerContextMenuCommand({
    id: 'feature:inspect',
    name: 'Inspect',
    run() {},
  })
  unregisterMenu()
  await manager.disposeAll()
})
