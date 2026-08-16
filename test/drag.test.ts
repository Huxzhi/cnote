import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DragManager,
  findAcceptingDropZone,
} from '../src/drag/DragManager.ts'
import { parseDragPayload } from '../src/drag/types.ts'

function memoryTransfer() {
  const values = new Map()
  return {
    types: [],
    effectAllowed: 'none',
    dropEffect: 'none',
    setData(type, value) {
      if (!this.types.includes(type)) this.types.push(type)
      values.set(type, value)
    },
    getData(type) {
      return values.get(type) ?? ''
    },
  }
}

test('DragSession exposes payload during protected dragover and clears cleanly', () => {
  const manager = new DragManager(null)
  const transfer = memoryTransfer()
  const payload = { kind: 'leaf', leafId: 'leaf-1' }
  manager.setPayload(transfer, payload)

  assert.deepEqual(manager.getPayload(transfer), payload)
  assert.deepEqual(manager.getSession()?.payload, payload)

  manager.clearSession()
  assert.deepEqual(manager.getPayload(transfer), payload)
  assert.equal(manager.getSession(), null)
})

test('DragManager keeps sessions isolated between App instances', () => {
  const first = new DragManager(null)
  const second = new DragManager(null)
  first.setPayload(memoryTransfer(), { kind: 'leaf', leafId: 'leaf-1' })

  assert.equal(second.getSession(), null)
  assert.equal(second.getPayload(null), null)
})

test('parseDragPayload validates every supported payload shape', () => {
  assert.deepEqual(
    parseDragPayload(
      JSON.stringify({
        kind: 'view-type',
        viewType: 'calendar',
        title: 'Calendar',
        state: { month: 7 },
      }),
    ),
    {
      kind: 'view-type',
      viewType: 'calendar',
      title: 'Calendar',
      state: { month: 7 },
    },
  )
  assert.equal(parseDragPayload('{"kind":"leaf"}'), null)
  assert.equal(parseDragPayload('{"kind":"vault-entry","entry":{}}'), null)
  assert.equal(parseDragPayload('{invalid-json'), null)
})

test('Drop Zone routing selects the deepest accepting zone', () => {
  const innerTarget = new EventTarget()
  const outerTarget = new EventTarget()
  const calls = []
  const inner = {
    accepts: (payload) => payload.kind === 'view-component',
    resolve: () => null,
    preview: () => {},
    drop: () => {},
  }
  const outer = {
    accepts: () => true,
    resolve: () => null,
    preview: () => {},
    drop: () => {},
  }
  const zones = new Map([
    [innerTarget, inner],
    [outerTarget, outer],
  ])
  const selected = findAcceptingDropZone(
    [innerTarget, outerTarget],
    {
      kind: 'view-component',
      sourceLeafId: 'leaf-1',
      componentId: 'card-1',
    },
    (target) => {
      calls.push(target)
      return zones.get(target) ?? null
    },
  )

  assert.equal(selected, inner)
  assert.deepEqual(calls, [innerTarget])
})
