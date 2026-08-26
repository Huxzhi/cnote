import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createCanvasEdge,
  createCanvasFileNode,
  createCanvasGroupNode,
  createCanvasLinkNode,
  createCanvasTextNode,
  parseCanvasDocument,
  serializeCanvasDocument,
} from '../src/plugins/core/canvas/canvasDocument.ts'

test('JSON Canvas 1.0 document parses and round-trips native fields', () => {
  const source = JSON.stringify({
    nodes: [
      {
        id: 'text-1',
        type: 'text',
        x: 0,
        y: 10,
        width: 240,
        height: 120,
        text: '# Card',
        color: '4',
        custom: { preserved: true },
      },
      {
        id: 'file-1',
        type: 'file',
        x: 400,
        y: 10,
        width: 300,
        height: 180,
        file: 'Notes/Example.md',
        subpath: '#Heading',
      },
    ],
    edges: [
      {
        id: 'edge-1',
        fromNode: 'text-1',
        fromSide: 'right',
        toNode: 'file-1',
        toSide: 'left',
        toEnd: 'arrow',
        label: 'reference',
      },
    ],
    metadata: { preserved: true },
  })

  const parsed = parseCanvasDocument(source)
  assert.equal(parsed.error, null)
  assert.equal(parsed.document?.nodes.length, 2)
  assert.deepEqual(parsed.document?.nodes[0].custom, { preserved: true })
  assert.deepEqual(parsed.document?.metadata, { preserved: true })
  assert.deepEqual(
    parseCanvasDocument(serializeCanvasDocument(parsed.document!)).document,
    parsed.document,
  )
})

test('empty Canvas source becomes an empty native document', () => {
  assert.deepEqual(parseCanvasDocument('').document, { nodes: [], edges: [] })
})

test('Canvas parser rejects duplicate ids and dangling edges', () => {
  const duplicate = parseCanvasDocument(JSON.stringify({
    nodes: [
      node('same', 0),
      node('same', 300),
    ],
  }))
  assert.match(duplicate.error ?? '', /id 重复/)

  const dangling = parseCanvasDocument(JSON.stringify({
    nodes: [node('a', 0)],
    edges: [{ id: 'e', fromNode: 'a', toNode: 'missing' }],
  }))
  assert.match(dangling.error ?? '', /不存在的节点/)
})

test('Canvas factories create every editable native node and edge type', () => {
  const text = createCanvasTextNode(1.4, 2.6)
  const file = createCanvasFileNode('A.md', 20, 30)
  const link = createCanvasLinkNode('https://example.com', 40, 50)
  const group = createCanvasGroupNode(60, 70)
  const edge = createCanvasEdge(text.id, file.id)

  assert.deepEqual(
    [text.type, file.type, link.type, group.type],
    ['text', 'file', 'link', 'group'],
  )
  assert.equal(text.x, 1)
  assert.equal(text.y, 3)
  assert.equal(edge.fromNode, text.id)
  assert.equal(edge.toNode, file.id)
  assert.equal(edge.toEnd, 'arrow')
})

function node(id: string, x: number) {
  return {
    id,
    type: 'text',
    x,
    y: 0,
    width: 200,
    height: 100,
    text: '',
  }
}
