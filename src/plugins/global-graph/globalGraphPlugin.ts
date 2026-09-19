import { Network } from 'lucide'
import { ItemView } from '../../components/ItemView.ts'
import type { WorkspaceLeaf } from '../../workspace/runtime.ts'
import { Plugin } from '../plugins.ts'
import {
  buildGlobalLinkGraph,
  layoutGlobalLinkGraph,
  type GlobalLinkGraph,
} from './globalGraph.ts'

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'
const MIN_GRAPH_WIDTH = 1200
const MIN_GRAPH_HEIGHT = 800

export class GlobalGraphView extends ItemView {
  private disposeViewport: (() => void) | null = null

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.contentEl.className = 'workspace-view-content global-graph-view'
    const refresh = () => this.render()
    this.register(this.app.metadataCache.on('changed', refresh))
    this.register(this.app.metadataCache.on('deleted', refresh))
    this.register(this.app.metadataCache.on('resolved', refresh))
    this.render()
  }

  getViewType(): string {
    return 'global-graph'
  }

  getDisplayText(): string {
    return '全局双链'
  }

  override onClose(): void {
    this.disposeViewport?.()
    this.disposeViewport = null
  }

  private render(): void {
    this.disposeViewport?.()
    this.disposeViewport = null
    this.contentEl.replaceChildren()
    const graph = buildGlobalLinkGraph(
      this.app.metadataCache.values(),
      (path) => this.app.metadataCache.getResolvedLinks(path),
    )
    this.contentEl.appendChild(this.renderHeader(graph))

    if (graph.nodes.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'global-graph-view__empty'
      empty.textContent = 'Vault 中暂无 Markdown 文件'
      this.contentEl.appendChild(empty)
      return
    }

    const stage = document.createElement('div')
    stage.className = 'global-graph-view__stage'
    const svg = document.createElementNS(SVG_NAMESPACE, 'svg')
    svg.classList.add('global-graph-view__graph')
    svg.setAttribute('role', 'img')
    svg.setAttribute('aria-label', 'Vault 全局文件双链图')
    const viewport = document.createElementNS(SVG_NAMESPACE, 'g')
    viewport.classList.add('global-graph-view__viewport')

    const graphWidth = Math.max(
      MIN_GRAPH_WIDTH,
      Math.ceil(Math.sqrt(graph.nodes.length)) * 85,
    )
    const graphHeight = Math.max(MIN_GRAPH_HEIGHT, graphWidth * (2 / 3))
    const positions = layoutGlobalLinkGraph(graph, graphWidth, graphHeight)
    const byPath = new Map(positions.map((node) => [node.path, node]))
    const edges = document.createElementNS(SVG_NAMESPACE, 'g')
    edges.classList.add('global-graph-view__edges')
    for (const edge of graph.edges) {
      const source = byPath.get(edge.source)
      const target = byPath.get(edge.target)
      if (!source || !target) continue
      const line = document.createElementNS(SVG_NAMESPACE, 'line')
      line.classList.add('global-graph-view__edge')
      if (edge.bidirectional)
        line.classList.add('global-graph-view__edge--bidirectional')
      line.setAttribute('x1', String(source.x))
      line.setAttribute('y1', String(source.y))
      line.setAttribute('x2', String(target.x))
      line.setAttribute('y2', String(target.y))
      line.setAttribute('stroke-width', String(Math.min(4, 1 + Math.log2(edge.links))))
      const title = document.createElementNS(SVG_NAMESPACE, 'title')
      title.textContent = `${edge.source} ↔ ${edge.target} · ${edge.links} 个链接${
        edge.bidirectional ? ' · 双向' : ''
      }`
      line.appendChild(title)
      edges.appendChild(line)
    }
    viewport.appendChild(edges)

    const nodes = document.createElementNS(SVG_NAMESPACE, 'g')
    nodes.classList.add('global-graph-view__nodes')
    for (const node of positions) {
      const group = document.createElementNS(SVG_NAMESPACE, 'g')
      group.classList.add('global-graph-view__node')
      if (node.degree === 0)
        group.classList.add('global-graph-view__node--isolated')
      group.setAttribute('transform', `translate(${node.x} ${node.y})`)
      group.setAttribute('tabindex', '0')
      group.setAttribute('role', 'button')
      group.setAttribute('aria-label', `打开 ${node.path}`)

      const circle = document.createElementNS(SVG_NAMESPACE, 'circle')
      circle.setAttribute('r', String(Math.min(15, 6 + Math.sqrt(node.degree) * 2.2)))
      const label = document.createElementNS(SVG_NAMESPACE, 'text')
      label.setAttribute('x', '0')
      label.setAttribute('y', '-13')
      label.textContent = node.name
      const title = document.createElementNS(SVG_NAMESPACE, 'title')
      title.textContent = `${node.path}\n${node.inbound} 个入链 · ${node.outbound} 个出链`
      group.append(circle, label, title)
      const open = () => this.app.workspace.openFile(node.path)
      group.addEventListener('click', open)
      group.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        open()
      })
      nodes.appendChild(group)
    }
    viewport.appendChild(nodes)
    svg.appendChild(viewport)
    stage.appendChild(svg)
    this.contentEl.appendChild(stage)

    const reset = this.contentEl.querySelector<HTMLButtonElement>(
      '.global-graph-view__reset',
    )!
    this.disposeViewport = attachGraphViewport(
      svg,
      reset,
      graphWidth,
      graphHeight,
    )
  }

  private renderHeader(graph: GlobalLinkGraph): HTMLElement {
    const header = document.createElement('header')
    header.className = 'global-graph-view__header'
    const titleGroup = document.createElement('div')
    titleGroup.className = 'global-graph-view__title-group'
    const title = document.createElement('h2')
    title.className = 'global-graph-view__title'
    title.textContent = '全局双链'
    const stats = document.createElement('span')
    stats.className = 'global-graph-view__stats'
    const bidirectional = graph.edges.filter((edge) => edge.bidirectional).length
    stats.textContent = `${graph.nodes.length} 个文件 · ${graph.edges.length} 条连接 · ${bidirectional} 条双向连接`
    titleGroup.append(title, stats)
    const hint = document.createElement('span')
    hint.className = 'global-graph-view__hint'
    hint.textContent = '滚轮缩放 · 拖动画布 · 点击节点打开文件'
    const reset = document.createElement('button')
    reset.type = 'button'
    reset.className = 'global-graph-view__reset'
    reset.textContent = '重置视图'
    header.append(titleGroup, hint, reset)
    return header
  }
}

export class GlobalGraphPlugin extends Plugin {
  static manifest = {
    version: '1.0.0', apiVersion: 1, execution: 'host',
    permissions: ["metadata.read","vault.read","ui.views","ui.commands"],
    vaultPaths: ['**'],

    id: 'global-graph',
    name: '全局双链',
    description: '以可缩放图谱展示 Vault 中所有 Markdown 文件及其双链关系。',
  }

  onload(): void {
    this.registerView('global-graph', (leaf) => new GlobalGraphView(leaf))
    this.addRibbonIcon({
      id: 'global-graph',
      title: '打开全局双链',
      icon: Network,
      onClick: () => this.app.openViewTab('global-graph', '全局双链'),
    })
    this.addCommand({
      id: 'open',
      name: '打开全局双链',
      callback: () => this.app.openViewTab('global-graph', '全局双链'),
    })
  }
}

interface ViewBox {
  x: number
  y: number
  width: number
  height: number
}

function attachGraphViewport(
  svg: SVGSVGElement,
  reset: HTMLButtonElement,
  graphWidth: number,
  graphHeight: number,
): () => void {
  const initial: ViewBox = {
    x: 0,
    y: 0,
    width: graphWidth,
    height: graphHeight,
  }
  let viewBox = { ...initial }
  let drag: { pointerId: number; x: number; y: number; viewBox: ViewBox } | null = null
  const apply = () =>
    svg.setAttribute(
      'viewBox',
      `${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`,
    )
  const onReset = () => {
    viewBox = { ...initial }
    apply()
  }
  const onWheel = (event: WheelEvent) => {
    event.preventDefault()
    const rect = svg.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return
    const ratioX = (event.clientX - rect.left) / rect.width
    const ratioY = (event.clientY - rect.top) / rect.height
    const factor = Math.exp(event.deltaY * 0.001)
    const width = clamp(viewBox.width * factor, 280, graphWidth * 4)
    const height = width * (graphHeight / graphWidth)
    const worldX = viewBox.x + ratioX * viewBox.width
    const worldY = viewBox.y + ratioY * viewBox.height
    viewBox = {
      x: worldX - ratioX * width,
      y: worldY - ratioY * height,
      width,
      height,
    }
    apply()
  }
  const onPointerDown = (event: PointerEvent) => {
    const target = event.target as Element | null
    if (target?.closest('.global-graph-view__node')) return
    drag = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      viewBox: { ...viewBox },
    }
    svg.setPointerCapture(event.pointerId)
    svg.classList.add('global-graph-view__graph--dragging')
  }
  const onPointerMove = (event: PointerEvent) => {
    if (!drag || drag.pointerId !== event.pointerId) return
    const rect = svg.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return
    viewBox = {
      ...drag.viewBox,
      x: drag.viewBox.x - ((event.clientX - drag.x) / rect.width) * drag.viewBox.width,
      y: drag.viewBox.y - ((event.clientY - drag.y) / rect.height) * drag.viewBox.height,
    }
    apply()
  }
  const stopDragging = (event: PointerEvent) => {
    if (!drag || drag.pointerId !== event.pointerId) return
    drag = null
    svg.classList.remove('global-graph-view__graph--dragging')
    if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId)
  }

  apply()
  reset.addEventListener('click', onReset)
  svg.addEventListener('wheel', onWheel, { passive: false })
  svg.addEventListener('pointerdown', onPointerDown)
  svg.addEventListener('pointermove', onPointerMove)
  svg.addEventListener('pointerup', stopDragging)
  svg.addEventListener('pointercancel', stopDragging)
  return () => {
    reset.removeEventListener('click', onReset)
    svg.removeEventListener('wheel', onWheel)
    svg.removeEventListener('pointerdown', onPointerDown)
    svg.removeEventListener('pointermove', onPointerMove)
    svg.removeEventListener('pointerup', stopDragging)
    svg.removeEventListener('pointercancel', stopDragging)
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
