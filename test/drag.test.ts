import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DragManager,
  findAcceptingDropZone,
} from '../src/drag/DragManager.ts'
import { parseDragPayload } from '../src/drag/types.ts'
import { attachContentDropTarget, attachStripDropTarget } from '../src/workspace/interactions.ts'

test('pane edges split tabs only; file drops remain accepted on the tab strip', () => {
  let zone
  const manager = { register(_element, value) { zone = value } }
  const calls = []
  const workspace = { splitLeaf(...args) { calls.push(args) } }
  const element = {
    ownerDocument: {createElement:()=>({style:{}})},
    appendChild() {},
    getBoundingClientRect:()=>({left:0,top:0,width:400,height:400}),
  }
  const node = {id:'tabs',children:[]}
  attachContentDropTarget(manager,workspace,element,node)
  const file = {kind:'vault-entry',entry:{kind:'file',path:'A.md',name:'A.md'}}
  assert.equal(zone.accepts(file),false)
  assert.equal(zone.accepts({kind:'view-type',viewType:'search',title:'Search'}),false)
  const tab = {kind:'leaf',leafId:'leaf'}
  assert.equal(zone.accepts(tab),true)
  for (const [clientX,clientY,edge] of [[200,5,'top'],[200,395,'bottom'],[5,200,'left'],[395,200,'right']]) {
    const intent = zone.resolve({clientX,clientY},tab)
    zone.drop(intent,file)
    assert.equal(calls.length,0)
    zone.drop(intent,tab)
    assert.deepEqual(calls.pop(),['leaf','tabs',edge])
  }
  attachStripDropTarget(manager,workspace,element,node)
  assert.equal(zone.accepts(file),true)
})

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
