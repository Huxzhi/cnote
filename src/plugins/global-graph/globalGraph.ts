import { basename } from '../../vault/adapters/VaultAdapter.ts'

export interface GlobalLinkNode {
  path: string
  name: string
  inbound: number
  outbound: number
  degree: number
}

export interface GlobalLinkEdge {
  source: string
  target: string
  links: number
  bidirectional: boolean
}

export interface GlobalLinkGraph {
  nodes: GlobalLinkNode[]
  edges: GlobalLinkEdge[]
}

export interface PositionedGlobalLinkNode extends GlobalLinkNode {
  x: number
  y: number
}

interface MutableEdge {
  source: string
  target: string
  links: number
  directions: Set<string>
}

/** Build one vault-wide graph from MetadataCache's resolved link index. */
export function buildGlobalLinkGraph(
  files: readonly { path: string }[],
  getResolvedLinks: (path: string) => ReadonlyMap<string, number>,
): GlobalLinkGraph {
  const paths = [...new Set(files.map((file) => file.path))].sort((left, right) =>
    left.localeCompare(right),
  )
  const known = new Set(paths)
  const counts = new Map(
    paths.map((path) => [path, { inbound: 0, outbound: 0, neighbors: new Set<string>() }]),
  )
  const mutableEdges = new Map<string, MutableEdge>()

  for (const source of paths) {
    for (const [target, rawCount] of getResolvedLinks(source)) {
      if (!known.has(target) || target === source) continue
      const links = Math.max(1, Math.trunc(rawCount))
      counts.get(source)!.outbound += links
      counts.get(target)!.inbound += links
      counts.get(source)!.neighbors.add(target)
      counts.get(target)!.neighbors.add(source)

      const [first, second] = source < target
        ? [source, target]
        : [target, source]
      const key = `${first}\0${second}`
      let edge = mutableEdges.get(key)
      if (!edge) {
        edge = {
          source: first,
          target: second,
          links: 0,
          directions: new Set(),
        }
        mutableEdges.set(key, edge)
      }
      edge.links += links
      edge.directions.add(`${source}\0${target}`)
    }
  }

  return {
    nodes: paths.map((path) => {
      const count = counts.get(path)!
      return {
        path,
        name: basename(path).replace(/\.md$/i, ''),
        inbound: count.inbound,
        outbound: count.outbound,
        degree: count.neighbors.size,
      }
    }),
    edges: [...mutableEdges.values()]
      .map((edge) => ({
        source: edge.source,
        target: edge.target,
        links: edge.links,
        bidirectional: edge.directions.size > 1,
      }))
      .sort(
        (left, right) =>
          left.source.localeCompare(right.source) ||
          left.target.localeCompare(right.target),
      ),
  }
}

/** Deterministic lightweight force layout; isolated files stay on the outer ring. */
export function layoutGlobalLinkGraph(
  graph: GlobalLinkGraph,
  width = 1200,
  height = 800,
): PositionedGlobalLinkNode[] {
  if (graph.nodes.length === 0) return []
  const centerX = width / 2
  const centerY = height / 2
  const linked = graph.nodes
    .filter((node) => node.degree > 0)
    .sort((left, right) => right.degree - left.degree || left.path.localeCompare(right.path))
  const isolated = graph.nodes
    .filter((node) => node.degree === 0)
    .sort((left, right) => left.path.localeCompare(right.path))
  const positions = new Map<string, { x: number; y: number }>()
  const goldenAngle = Math.PI * (3 - Math.sqrt(5))
  const spacing = Math.min(
    54,
    Math.max(24, Math.min(width, height) / (2 * Math.sqrt(Math.max(1, linked.length)))),
  )

  linked.forEach((node, index) => {
    const radius = index === 0 ? 0 : 52 + Math.sqrt(index) * spacing
    const angle = index * goldenAngle
    positions.set(node.path, {
      x: centerX + Math.cos(angle) * radius,
      y: centerY + Math.sin(angle) * radius,
    })
  })

  const iterations = linked.length > 350 ? 32 : linked.length > 180 ? 44 : 72
  const linkedPaths = new Set(linked.map((node) => node.path))
  for (let iteration = 0; iteration < iterations; iteration++) {
    const movements = new Map(linked.map((node) => [node.path, { x: 0, y: 0 }]))

    // Pairwise repulsion produces a clearer small graph. Large vaults retain
    // the spiral seed and only run edge attraction, avoiding O(n²) work.
    if (linked.length <= 350) {
      for (let leftIndex = 0; leftIndex < linked.length; leftIndex++) {
        const left = positions.get(linked[leftIndex].path)!
        for (let rightIndex = leftIndex + 1; rightIndex < linked.length; rightIndex++) {
          const right = positions.get(linked[rightIndex].path)!
          let dx = right.x - left.x
          let dy = right.y - left.y
          let distance = Math.hypot(dx, dy)
          if (distance < 0.01) {
            dx = 0.01
            dy = 0
            distance = 0.01
          }
          if (distance > 230) continue
          const force = (230 - distance) * 0.009
          const moveX = (dx / distance) * force
          const moveY = (dy / distance) * force
          movements.get(linked[leftIndex].path)!.x -= moveX
          movements.get(linked[leftIndex].path)!.y -= moveY
          movements.get(linked[rightIndex].path)!.x += moveX
          movements.get(linked[rightIndex].path)!.y += moveY
        }
      }
    }

    for (const edge of graph.edges) {
      if (!linkedPaths.has(edge.source) || !linkedPaths.has(edge.target)) continue
      const source = positions.get(edge.source)!
      const target = positions.get(edge.target)!
      const dx = target.x - source.x
      const dy = target.y - source.y
      const distance = Math.max(1, Math.hypot(dx, dy))
      const force = (distance - 135) * 0.018
      const moveX = (dx / distance) * force
      const moveY = (dy / distance) * force
      movements.get(edge.source)!.x += moveX
      movements.get(edge.source)!.y += moveY
      movements.get(edge.target)!.x -= moveX
      movements.get(edge.target)!.y -= moveY
    }

    for (const node of linked) {
      const position = positions.get(node.path)!
      const movement = movements.get(node.path)!
      position.x += movement.x + (centerX - position.x) * 0.006
      position.y += movement.y + (centerY - position.y) * 0.006
      position.x = clamp(position.x, 55, width - 55)
      position.y = clamp(position.y, 55, height - 55)
    }
  }

  const outerRadiusX = Math.max(80, width / 2 - 62)
  const outerRadiusY = Math.max(80, height / 2 - 62)
  isolated.forEach((node, index) => {
    const angle = -Math.PI / 2 + (index / Math.max(1, isolated.length)) * Math.PI * 2
    positions.set(node.path, {
      x: centerX + Math.cos(angle) * outerRadiusX,
      y: centerY + Math.sin(angle) * outerRadiusY,
    })
  })

  return graph.nodes.map((node) => ({ ...node, ...positions.get(node.path)! }))
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
