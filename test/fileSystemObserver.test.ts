import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TestOpfsVault } from './support/opfs.ts'

test('OpfsVault converts FileSystemObserver records into Vault events', async () => {
  let callback: ((records: unknown[]) => void) | null = null
  let disconnected = false
  class FakeObserver {
    constructor(next: (records: unknown[]) => void) {
      callback = next
    }

    async observe(): Promise<void> {}

    disconnect(): void {
      disconnected = true
    }
  }
  Object.defineProperty(globalThis, 'FileSystemObserver', {
    configurable: true,
    value: FakeObserver,
  })
  try {
    const vault = new TestOpfsVault()
    assert.equal(vault.capabilities.watch, true)
    const events: unknown[] = []
    vault.on('create', (path) => events.push(['create', path]))
    vault.on('modify', (path) => events.push(['modify', path]))
    vault.on('delete', (path) => events.push(['delete', path]))
    vault.on('rename', (oldPath, newPath) =>
      events.push(['rename', oldPath, newPath]))
    vault.on('rescan', () => events.push(['rescan']))

    const stop = vault.startWatching()
    assert.ok(stop)
    callback?.([
      record('appeared', ['notes', 'new.md'], 'file'),
      record('modified', ['notes', 'new.md'], 'file'),
      record('moved', ['notes', 'renamed.md'], 'file', ['notes', 'new.md']),
      record('disappeared', ['notes', 'renamed.md'], null),
      record('unknown', [], null),
    ])

    assert.deepEqual(events, [
      ['create', 'notes/new.md'],
      ['modify', 'notes/new.md'],
      ['rename', 'notes/new.md', 'notes/renamed.md'],
      ['delete', 'notes/renamed.md'],
      ['rescan'],
    ])
    stop?.()
    assert.equal(disconnected, true)
  } finally {
    Reflect.deleteProperty(globalThis, 'FileSystemObserver')
  }
})

function record(
  type: string,
  relativePathComponents: string[],
  kind: 'file' | 'directory' | null,
  relativePathMovedFrom?: string[],
): Record<string, unknown> {
  return {
    type,
    relativePathComponents,
    changedHandle: kind ? { kind } : null,
    ...(relativePathMovedFrom ? { relativePathMovedFrom } : {}),
  }
}
