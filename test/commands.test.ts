import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CommandManager, formatHotkey, matchesHotkey } from '../src/commands.ts'
import { filterCommands } from '../src/components/CommandPalette.ts'

class FakeDocument {
  listener = null
  addEventListener(_name, listener) {
    this.listener = listener
  }
  removeEventListener(_name, listener) {
    if (this.listener === listener) this.listener = null
  }
  keydown(overrides = {}) {
    const event = {
      key: '',
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      defaultPrevented: false,
      isComposing: false,
      repeat: false,
      prevented: false,
      stopped: false,
      preventDefault() { this.prevented = true },
      stopPropagation() { this.stopped = true },
      ...overrides,
    }
    this.listener?.(event)
    return event
  }
}

const isMac =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform)
const modPress = isMac ? { metaKey: true } : { ctrlKey: true }

test('CommandManager executes registered hotkeys and unregisters commands', () => {
  const target = new FakeDocument()
  const commands = new CommandManager(target)
  let calls = 0
  const remove = commands.addCommand({
    id: 'test:run',
    name: 'Run',
    hotkeys: [{ modifiers: ['Mod', 'Shift'], key: 'p' }],
    callback: () => { calls++ },
  })

  const ignored = target.keydown({ key: 'p', ...modPress })
  assert.equal(calls, 0)
  assert.equal(ignored.prevented, false)

  const handled = target.keydown({ key: 'P', ...modPress, shiftKey: true })
  assert.equal(calls, 1)
  assert.equal(handled.prevented, true)
  assert.equal(handled.stopped, true)

  remove()
  assert.equal(commands.executeCommandById('test:run'), false)
  commands.dispose()
  assert.equal(target.listener, null)
})

test('checkCallback controls availability and execution', () => {
  const commands = new CommandManager(null)
  const phases = []
  let enabled = false
  commands.addCommand({
    id: 'test:checked',
    name: 'Checked',
    checkCallback: (checking) => {
      phases.push(checking)
      return enabled
    },
  })

  assert.equal(commands.executeCommandById('test:checked'), false)
  assert.equal(commands.isCommandAvailable('test:checked'), false)
  enabled = true
  assert.equal(commands.isCommandAvailable('test:checked'), true)
  assert.equal(commands.executeCommandById('test:checked'), true)
  assert.deepEqual(phases, [true, true, true, true, false])
})

test('command palette filters names and ids with stable relevance', () => {
  const commands = [
    { id: 'workspace:close', name: '关闭标签页', callback() {} },
    { id: 'app:open-settings', name: '打开设置', callback() {} },
    { id: 'daily-notes:open', name: '打开今日日记', callback() {} },
  ]

  assert.deepEqual(
    filterCommands(commands, '打开').map((command) => command.id),
    ['app:open-settings', 'daily-notes:open'],
  )
  assert.deepEqual(
    filterCommands(commands, 'daily').map((command) => command.id),
    ['daily-notes:open'],
  )
})

test('hotkey matching requires exact modifiers', () => {
  const event = {
    key: 'w',
    ctrlKey: !isMac,
    metaKey: isMac,
    altKey: false,
    shiftKey: false,
  }
  assert.equal(matchesHotkey(event, { modifiers: ['Mod'], key: 'W' }), true)
  assert.equal(matchesHotkey({ ...event, altKey: true }, { modifiers: ['Mod'], key: 'W' }), false)
  assert.equal(
    formatHotkey({ modifiers: ['Mod', 'Shift'], key: 'p' }),
    isMac ? '⌘⇧P' : 'Ctrl+Shift+P',
  )
})
