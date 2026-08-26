export type CanvasNodeType = 'text' | 'file' | 'link' | 'group'
export type CanvasSide = 'top' | 'right' | 'bottom' | 'left'
export type CanvasEnd = 'none' | 'arrow'
export type CanvasColor = string

export interface CanvasNodeBase {
  id: string
  type: CanvasNodeType
  x: number
  y: number
  width: number
  height: number
  color?: CanvasColor
  [key: string]: unknown
}

export interface CanvasTextNode extends CanvasNodeBase {
  type: 'text'
  text: string
}

export interface CanvasFileNode extends CanvasNodeBase {
  type: 'file'
  file: string
  subpath?: string
}

export interface CanvasLinkNode extends CanvasNodeBase {
  type: 'link'
  url: string
}

export interface CanvasGroupNode extends CanvasNodeBase {
  type: 'group'
  label?: string
  background?: string
  backgroundStyle?: 'cover' | 'ratio' | 'repeat'
}

export type CanvasNode =
  | CanvasTextNode
  | CanvasFileNode
  | CanvasLinkNode
  | CanvasGroupNode

export interface CanvasEdge {
  id: string
  fromNode: string
  fromSide?: CanvasSide
  fromEnd?: CanvasEnd
  toNode: string
  toSide?: CanvasSide
  toEnd?: CanvasEnd
  color?: CanvasColor
  label?: string
  [key: string]: unknown
}

export interface CanvasDocument {
  nodes: CanvasNode[]
  edges: CanvasEdge[]
  [key: string]: unknown
}

export interface CanvasParseResult {
  document: CanvasDocument | null
  error: string | null
}

const NODE_TYPES = new Set<CanvasNodeType>([
  'text',
  'file',
  'link',
  'group',
])
const SIDES = new Set<CanvasSide>(['top', 'right', 'bottom', 'left'])
const ENDS = new Set<CanvasEnd>(['none', 'arrow'])

export function parseCanvasDocument(source: string): CanvasParseResult {
  try {
    const parsed: unknown = source.trim() === '' ? {} : JSON.parse(source)
    if (!isRecord(parsed)) throw new Error('Canvas 顶层必须是 JSON 对象')
    if (parsed.nodes !== undefined && !Array.isArray(parsed.nodes))
      throw new Error('Canvas nodes 必须是数组')
    if (parsed.edges !== undefined && !Array.isArray(parsed.edges))
      throw new Error('Canvas edges 必须是数组')

    const nodes = (parsed.nodes ?? []).map((value, index) =>
      parseNode(value, index))
    const nodeIds = new Set<string>()
    for (const node of nodes) {
      if (nodeIds.has(node.id)) throw new Error(`Canvas 节点 id 重复：${node.id}`)
      nodeIds.add(node.id)
    }
    const edges = (parsed.edges ?? []).map((value, index) =>
      parseEdge(value, index))
    const edgeIds = new Set<string>()
    for (const edge of edges) {
      if (edgeIds.has(edge.id)) throw new Error(`Canvas 连线 id 重复：${edge.id}`)
      if (!nodeIds.has(edge.fromNode) || !nodeIds.has(edge.toNode))
        throw new Error(`Canvas 连线引用了不存在的节点：${edge.id}`)
      edgeIds.add(edge.id)
    }

    return {
      document: { ...parsed, nodes, edges },
      error: null,
    }
  } catch (error) {
    return {
      document: null,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

export function serializeCanvasDocument(document: CanvasDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`
}

export function createCanvasTextNode(x: number, y: number): CanvasTextNode {
  return {
    id: createCanvasId('node'),
    type: 'text',
    x: Math.round(x),
    y: Math.round(y),
    width: 260,
    height: 160,
    text: '',
  }
}

export function createCanvasFileNode(
  file: string,
  x: number,
  y: number,
): CanvasFileNode {
  return {
    id: createCanvasId('node'),
    type: 'file',
    x: Math.round(x),
    y: Math.round(y),
    width: 300,
    height: 180,
    file,
  }
}

export function createCanvasLinkNode(
  url: string,
  x: number,
  y: number,
): CanvasLinkNode {
  return {
    id: createCanvasId('node'),
    type: 'link',
    x: Math.round(x),
    y: Math.round(y),
    width: 300,
    height: 140,
    url,
  }
}

export function createCanvasGroupNode(x: number, y: number): CanvasGroupNode {
  return {
    id: createCanvasId('node'),
    type: 'group',
    x: Math.round(x),
    y: Math.round(y),
    width: 420,
    height: 280,
    label: '分组',
  }
}

export function createCanvasEdge(
  fromNode: string,
  toNode: string,
): CanvasEdge {
  return {
    id: createCanvasId('edge'),
    fromNode,
    fromEnd: 'none',
    toNode,
    toEnd: 'arrow',
  }
}

function parseNode(value: unknown, index: number): CanvasNode {
  if (!isRecord(value)) throw new Error(`Canvas nodes[${index}] 必须是对象`)
  const id = requiredString(value.id, `nodes[${index}].id`)
  const type = requiredString(value.type, `nodes[${index}].type`)
  if (!NODE_TYPES.has(type as CanvasNodeType))
    throw new Error(`Canvas 节点类型不支持：${type}`)
  const base: CanvasNodeBase = {
    ...value,
    id,
    type: type as CanvasNodeType,
    x: requiredNumber(value.x, `nodes[${index}].x`),
    y: requiredNumber(value.y, `nodes[${index}].y`),
    width: positiveNumber(value.width, `nodes[${index}].width`),
    height: positiveNumber(value.height, `nodes[${index}].height`),
  }
  if (value.color !== undefined)
    base.color = requiredString(value.color, `nodes[${index}].color`)

  switch (base.type) {
    case 'text':
      return {
        ...base,
        type: 'text',
        text: requiredString(value.text, `nodes[${index}].text`, true),
      }
    case 'file': {
      const node: CanvasFileNode = {
        ...base,
        type: 'file',
        file: requiredString(value.file, `nodes[${index}].file`),
      }
      if (value.subpath !== undefined)
        node.subpath = requiredString(value.subpath, `nodes[${index}].subpath`)
      return node
    }
    case 'link':
      return {
        ...base,
        type: 'link',
        url: requiredString(value.url, `nodes[${index}].url`),
      }
    case 'group': {
      const node: CanvasGroupNode = { ...base, type: 'group' }
      if (value.label !== undefined)
        node.label = requiredString(value.label, `nodes[${index}].label`, true)
      if (value.background !== undefined)
        node.background = requiredString(
          value.background,
          `nodes[${index}].background`,
        )
      if (
        value.backgroundStyle === 'cover' ||
        value.backgroundStyle === 'ratio' ||
        value.backgroundStyle === 'repeat'
      ) node.backgroundStyle = value.backgroundStyle
      else if (value.backgroundStyle !== undefined)
        throw new Error(`Canvas nodes[${index}].backgroundStyle 的值无效`)
      return node
    }
  }
}

function parseEdge(value: unknown, index: number): CanvasEdge {
  if (!isRecord(value)) throw new Error(`Canvas edges[${index}] 必须是对象`)
  const edge: CanvasEdge = {
    ...value,
    id: requiredString(value.id, `edges[${index}].id`),
    fromNode: requiredString(value.fromNode, `edges[${index}].fromNode`),
    toNode: requiredString(value.toNode, `edges[${index}].toNode`),
  }
  if (value.fromSide !== undefined)
    edge.fromSide = enumValue(value.fromSide, SIDES, `edges[${index}].fromSide`)
  if (value.toSide !== undefined)
    edge.toSide = enumValue(value.toSide, SIDES, `edges[${index}].toSide`)
  if (value.fromEnd !== undefined)
    edge.fromEnd = enumValue(value.fromEnd, ENDS, `edges[${index}].fromEnd`)
  if (value.toEnd !== undefined)
    edge.toEnd = enumValue(value.toEnd, ENDS, `edges[${index}].toEnd`)
  if (value.color !== undefined)
    edge.color = requiredString(value.color, `edges[${index}].color`)
  if (value.label !== undefined)
    edge.label = requiredString(value.label, `edges[${index}].label`, true)
  return edge
}

function requiredString(
  value: unknown,
  path: string,
  allowEmpty = false,
): string {
  if (typeof value !== 'string' || (!allowEmpty && value === ''))
    throw new Error(`Canvas ${path} 必须是字符串`)
  return value
}

function requiredNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new Error(`Canvas ${path} 必须是有限数字`)
  return value
}

function positiveNumber(value: unknown, path: string): number {
  const number = requiredNumber(value, path)
  if (number <= 0) throw new Error(`Canvas ${path} 必须大于 0`)
  return number
}

function enumValue<T extends string>(
  value: unknown,
  values: ReadonlySet<T>,
  path: string,
): T {
  if (typeof value !== 'string' || !values.has(value as T))
    throw new Error(`Canvas ${path} 的值无效`)
  return value as T
}

function createCanvasId(prefix: string): string {
  const random = globalThis.crypto?.randomUUID?.().replaceAll('-', '') ??
    `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`
  return `${prefix}-${random.slice(0, 16)}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
