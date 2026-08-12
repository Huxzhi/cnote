import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildGlobalLinkGraph,
  layoutGlobalLinkGraph,
} from '../src/plugins/global-graph/globalGraph.ts'

test('global graph aggregates resolved links and identifies bidirectional edges', () => {
  const links = new Map<string, ReadonlyMap<string, number>>([
    ['A.md', new Map([['folder/B.md', 2]])],
    ['folder/B.md', new Map([['A.md', 1], ['C.md', 1]])],
    ['C.md', new Map()],
    ['orphan.md', new Map()],
  ])
  const graph = buildGlobalLinkGraph(
    [...links.keys()].map((path) => ({ path })),
    (path) => links.get(path) ?? new Map(),
  )

  assert.deepEqual(graph.edges, [
    {
      source: 'A.md',
      target: 'folder/B.md',
      links: 3,
      bidirectional: true,
    },
    {
      source: 'C.md',
      target: 'folder/B.md',
      links: 1,
      bidirectional: false,
    },
  ])
  assert.deepEqual(
    graph.nodes.map(({ path, inbound, outbound, degree }) => ({
      path,
      inbound,
      outbound,
      degree,
    })),
    [
      { path: 'A.md', inbound: 1, outbound: 2, degree: 1 },
      { path: 'C.md', inbound: 1, outbound: 0, degree: 1 },
      { path: 'folder/B.md', inbound: 2, outbound: 2, degree: 2 },
      { path: 'orphan.md', inbound: 0, outbound: 0, degree: 0 },
    ],
  )
})

test('global graph layout includes linked and isolated files within the canvas', () => {
  const graph = buildGlobalLinkGraph(
    [{ path: 'A.md' }, { path: 'B.md' }, { path: 'orphan.md' }],
    (path) => path === 'A.md' ? new Map([['B.md', 1]]) : new Map(),
  )
  const positions = layoutGlobalLinkGraph(graph, 600, 400)
  assert.equal(positions.length, 3)
  assert.ok(
    positions.every(
      (node) =>
        Number.isFinite(node.x) &&
        Number.isFinite(node.y) &&
        node.x >= 0 &&
        node.x <= 600 &&
        node.y >= 0 &&
        node.y <= 400,
    ),
  )
  assert.equal(positions.find((node) => node.path === 'orphan.md')?.degree, 0)
})
