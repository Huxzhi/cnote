import {
  createElement as createLucideElement,
  FilePlus2,
  Group,
  Globe2,
  Link2,
  Minus,
  Plus,
  RotateCcw,
  StickyNote,
  Trash2,
  type IconNode,
} from 'lucide'
import { Notice } from '../../../components/Notice.ts'
import { TextFileView } from '../../../components/TextFileView.ts'
import { basename } from '../../../vault/adapters/VaultAdapter.ts'
import type { WorkspaceLeaf } from '../../../workspace/runtime.ts'
import {
  createCanvasEdge,
  createCanvasFileNode,
  createCanvasGroupNode,
  createCanvasLinkNode,
  createCanvasTextNode,
  parseCanvasDocument,
  serializeCanvasDocument,
  type CanvasDocument,
  type CanvasEdge,
  type CanvasNode,
  type CanvasSide,
} from './canvasDocument.ts'

interface CanvasViewportState {
  x: number
  y: number
  zoom: number
}

const SVG_NS = 'http://www.w3.org/2000/svg'

export class CanvasView extends TextFileView {
  private document: CanvasDocument | null = { nodes: [], edges: [] }
  private source = ''
  private readonly toolbarEl: HTMLElement
  private readonly viewportEl: HTMLElement
  private readonly stageEl: HTMLElement
  private readonly edgesEl: SVGSVGElement
  private readonly nodesEl: HTMLElement
  private readonly messageEl: HTMLElement
  private readonly connectButton: HTMLButtonElement
  private readonly nodeElements = new Map<string, HTMLElement>()
  private viewport: CanvasViewportState = { x: 80, y: 64, zoom: 1 }
  private selectedNodeId: string | null = null
  private selectedEdgeId: string | null = null
  private connectingFrom: string | null = null
  private connectionMode = false
  private viewportStateTimer: number | null = null

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.contentEl.className = 'workspace-view-content canvas-file-view'

    this.toolbarEl = document.createElement('div')
    this.toolbarEl.className = 'canvas-toolbar'
    this.toolbarEl.append(
      this.createTool(StickyNote, '新建文本卡片', () => this.addTextNode()),
      this.createTool(FilePlus2, '添加 Vault 文件', () => this.addFileNode()),
      this.createTool(Globe2, '添加网页链接', () => this.addLinkNode()),
      this.createTool(Group, '新建分组', () => this.addGroupNode()),
    )
    this.connectButton = this.createTool(Link2, '连接两个节点', () => {
      this.connectionMode = !this.connectionMode
      this.connectingFrom = null
      this.updateConnectionButton()
      this.updateSelectionClasses()
    })
    this.toolbarEl.appendChild(this.connectButton)

    const spacer = document.createElement('span')
    spacer.className = 'canvas-toolbar__spacer'
    this.toolbarEl.append(
      spacer,
      this.createTool(Minus, '缩小', () => this.setZoom(this.viewport.zoom / 1.2)),
      this.createTool(Plus, '放大', () => this.setZoom(this.viewport.zoom * 1.2)),
      this.createTool(RotateCcw, '适应画布', () => this.fitCanvas()),
      this.createTool(Trash2, '删除所选内容', () => this.deleteSelection()),
    )

    this.viewportEl = document.createElement('div')
    this.viewportEl.className = 'canvas-viewport'
    this.viewportEl.tabIndex = 0
    this.viewportEl.setAttribute('aria-label', 'Canvas 画布')
    this.stageEl = document.createElement('div')
    this.stageEl.className = 'canvas-stage'
    this.edgesEl = document.createElementNS(SVG_NS, 'svg')
    this.edgesEl.classList.add('canvas-edges')
    this.nodesEl = document.createElement('div')
    this.nodesEl.className = 'canvas-nodes'
    this.stageEl.append(this.edgesEl, this.nodesEl)
    this.viewportEl.appendChild(this.stageEl)

    this.messageEl = document.createElement('div')
    this.messageEl.className = 'canvas-message'
    this.messageEl.hidden = true
    this.contentEl.append(this.toolbarEl, this.viewportEl, this.messageEl)

    this.bindViewportInteractions()
    this.updateTransform()
    const vault = this.app.vault
    if (vault) {
      this.register(vault.on('modify', (path) => {
        if (path === this.file && !this.isDirty()) this.reloadFile()
      }))
    }
  }

  getViewType(): string {
    return 'canvas'
  }

  override getState(): unknown {
    return {
      ...asRecord(super.getState()),
      canvasViewport: { ...this.viewport },
    }
  }

  override setState(state: unknown): void {
    const value = asRecord(asRecord(state).canvasViewport)
    if (
      typeof value.x === 'number' && Number.isFinite(value.x) &&
      typeof value.y === 'number' && Number.isFinite(value.y) &&
      typeof value.zoom === 'number' && Number.isFinite(value.zoom)
    ) {
      this.viewport = {
        x: value.x,
        y: value.y,
        zoom: clamp(value.zoom, 0.2, 4),
      }
    }
    this.updateTransform()
    super.setState(state)
  }

  protected getViewData(): string {
    return this.document
      ? serializeCanvasDocument(this.document)
      : this.source
  }

  protected override onViewStateChanged(): void {
    const readOnly = this.getMode() === 'view'
    this.toolbarEl.hidden = readOnly
    this.viewportEl.inert = readOnly
    this.contentEl.classList.toggle('canvas-file-view--read-only', readOnly)
  }

  protected setViewData(data: string, _clear: boolean): void {
    this.source = data
    const parsed = parseCanvasDocument(data)
    if (!parsed.document) {
      this.document = null
      this.showMessage(`无法打开 Canvas：${parsed.error ?? '文件格式无效'}`)
      return
    }
    this.document = parsed.document
    this.selectedNodeId = null
    this.selectedEdgeId = null
    this.connectionMode = false
    this.connectingFrom = null
    this.hideMessage()
    this.renderDocument()
  }

  protected override onFileError(message: string): void {
    this.showMessage(message)
  }

  override onClose(): void {
    if (this.viewportStateTimer !== null) {
      window.clearTimeout(this.viewportStateTimer)
      this.viewportStateTimer = null
      this.leaf.setViewData(this.getState())
    }
    super.onClose()
  }

  private createTool(
    icon: IconNode,
    title: string,
    onClick: () => void,
  ): HTMLButtonElement {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'canvas-toolbar__button'
    button.title = title
    button.setAttribute('aria-label', title)
    button.appendChild(createLucideElement(icon))
    button.addEventListener('click', onClick)
    return button
  }

  private bindViewportInteractions(): void {
    this.viewportEl.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || isCanvasObject(event.target)) return
      this.select(null, null)
      const startX = event.clientX
      const startY = event.clientY
      const initialX = this.viewport.x
      const initialY = this.viewport.y
      this.viewportEl.setPointerCapture(event.pointerId)
      const move = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== event.pointerId) return
        this.viewport.x = initialX + moveEvent.clientX - startX
        this.viewport.y = initialY + moveEvent.clientY - startY
        this.updateTransform()
      }
      const finish = (upEvent: PointerEvent) => {
        if (upEvent.pointerId !== event.pointerId) return
        this.viewportEl.removeEventListener('pointermove', move)
        this.viewportEl.removeEventListener('pointerup', finish)
        this.viewportEl.removeEventListener('pointercancel', finish)
        this.persistViewportState()
      }
      this.viewportEl.addEventListener('pointermove', move)
      this.viewportEl.addEventListener('pointerup', finish)
      this.viewportEl.addEventListener('pointercancel', finish)
    })

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      if (event.ctrlKey || event.metaKey) {
        const factor = Math.exp(-event.deltaY * 0.002)
        this.zoomAt(event.clientX, event.clientY, this.viewport.zoom * factor)
      } else {
        this.viewport.x -= event.deltaX
        this.viewport.y -= event.deltaY
        this.updateTransform()
      }
      this.persistViewportState()
    }
    this.viewportEl.addEventListener('wheel', handleWheel, { passive: false })
    this.register(() => this.viewportEl.removeEventListener('wheel', handleWheel))

    this.viewportEl.addEventListener('keydown', (event) => {
      if (isTextInput(event.target)) return
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault()
        this.deleteSelection()
      }
      if ((event.ctrlKey || event.metaKey) && event.key === '0') {
        event.preventDefault()
        this.fitCanvas()
      }
    })
  }

  private renderDocument(): void {
    this.nodeElements.clear()
    this.nodesEl.replaceChildren()
    const document = this.document
    if (!document) return
    document.nodes.forEach((node, index) => {
      const element = this.renderNode(node)
      element.style.zIndex = String(index + 1)
      this.nodeElements.set(node.id, element)
      this.nodesEl.appendChild(element)
    })
    this.renderEdges()
    this.updateSelectionClasses()
  }

  private renderNode(node: CanvasNode): HTMLElement {
    const element = document.createElement('article')
    element.className = `canvas-node canvas-node--${node.type}`
    element.dataset.nodeId = node.id
    element.style.left = `${node.x}px`
    element.style.top = `${node.y}px`
    element.style.width = `${node.width}px`
    element.style.height = `${node.height}px`
    applyCanvasColor(element, node.color)

    if (node.type === 'text') {
      const editor = document.createElement('textarea')
      editor.className = 'canvas-node__text'
      editor.value = node.text
      editor.placeholder = '输入 Markdown 文本…'
      editor.addEventListener('input', () => {
        node.text = editor.value
        this.markDocumentChanged()
      })
      element.appendChild(editor)
    } else if (node.type === 'file') {
      const title = document.createElement('div')
      title.className = 'canvas-node__file-title'
      title.textContent = basename(node.file)
      const path = document.createElement('div')
      path.className = 'canvas-node__file-path'
      path.textContent = `${node.file}${node.subpath ?? ''}`
      element.append(title, path)
      element.addEventListener('dblclick', () => {
        void this.app.workspace.openFile(node.file)
      })
    } else if (node.type === 'link') {
      const link = document.createElement('a')
      link.className = 'canvas-node__link'
      link.href = node.url
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      link.textContent = node.url
      element.appendChild(link)
    } else {
      const label = document.createElement('input')
      label.className = 'canvas-node__group-label'
      label.value = node.label ?? ''
      label.placeholder = '分组名称'
      label.addEventListener('input', () => {
        node.label = label.value
        this.markDocumentChanged()
      })
      element.appendChild(label)
    }

    const resize = document.createElement('span')
    resize.className = 'canvas-node__resize'
    resize.setAttribute('aria-hidden', 'true')
    this.bindNodeResize(resize, element, node)
    element.appendChild(resize)

    element.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || isInteractiveTarget(event.target)) return
      event.stopPropagation()
      this.select(node.id, null)
      if (this.connectionMode) return
      const startX = event.clientX
      const startY = event.clientY
      const initialX = node.x
      const initialY = node.y
      element.setPointerCapture(event.pointerId)
      const move = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== event.pointerId) return
        node.x = Math.round(
          initialX + (moveEvent.clientX - startX) / this.viewport.zoom,
        )
        node.y = Math.round(
          initialY + (moveEvent.clientY - startY) / this.viewport.zoom,
        )
        element.style.left = `${node.x}px`
        element.style.top = `${node.y}px`
        this.renderEdges()
      }
      const finish = (upEvent: PointerEvent) => {
        if (upEvent.pointerId !== event.pointerId) return
        element.removeEventListener('pointermove', move)
        element.removeEventListener('pointerup', finish)
        element.removeEventListener('pointercancel', finish)
        if (node.x !== initialX || node.y !== initialY)
          this.markDocumentChanged()
      }
      element.addEventListener('pointermove', move)
      element.addEventListener('pointerup', finish)
      element.addEventListener('pointercancel', finish)
    })
    element.addEventListener('click', (event) => {
      event.stopPropagation()
      if (this.connectionMode) this.acceptConnectionNode(node.id)
      else this.select(node.id, null)
    })
    return element
  }

  private bindNodeResize(
    handle: HTMLElement,
    element: HTMLElement,
    node: CanvasNode,
  ): void {
    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      this.select(node.id, null)
      const startX = event.clientX
      const startY = event.clientY
      const width = node.width
      const height = node.height
      handle.setPointerCapture(event.pointerId)
      const move = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== event.pointerId) return
        node.width = Math.max(
          120,
          Math.round(width + (moveEvent.clientX - startX) / this.viewport.zoom),
        )
        node.height = Math.max(
          80,
          Math.round(height + (moveEvent.clientY - startY) / this.viewport.zoom),
        )
        element.style.width = `${node.width}px`
        element.style.height = `${node.height}px`
        this.renderEdges()
      }
      const finish = (upEvent: PointerEvent) => {
        if (upEvent.pointerId !== event.pointerId) return
        handle.removeEventListener('pointermove', move)
        handle.removeEventListener('pointerup', finish)
        handle.removeEventListener('pointercancel', finish)
        if (node.width !== width || node.height !== height)
          this.markDocumentChanged()
      }
      handle.addEventListener('pointermove', move)
      handle.addEventListener('pointerup', finish)
      handle.addEventListener('pointercancel', finish)
    })
  }

  private renderEdges(): void {
    const canvas = this.document
    this.edgesEl.replaceChildren()
    if (!canvas) return
    const markerId = `canvas-arrow-${this.leaf.id}`
    const defs = document.createElementNS(SVG_NS, 'defs')
    const marker = document.createElementNS(SVG_NS, 'marker')
    marker.setAttribute('id', markerId)
    marker.setAttribute('markerWidth', '8')
    marker.setAttribute('markerHeight', '8')
    marker.setAttribute('refX', '7')
    marker.setAttribute('refY', '4')
    marker.setAttribute('orient', 'auto-start-reverse')
    const arrow = document.createElementNS(SVG_NS, 'path')
    arrow.setAttribute('d', 'M 0 0 L 8 4 L 0 8 z')
    arrow.classList.add('canvas-edge__arrow')
    marker.appendChild(arrow)
    defs.appendChild(marker)
    this.edgesEl.appendChild(defs)

    const nodes = new Map(canvas.nodes.map((node) => [node.id, node]))
    for (const edge of canvas.edges) {
      const from = nodes.get(edge.fromNode)
      const to = nodes.get(edge.toNode)
      if (!from || !to) continue
      const d = edgePath(from, to, edge)
      const group = document.createElementNS(SVG_NS, 'g')
      group.classList.add('canvas-edge')
      group.classList.toggle(
        'canvas-edge--selected',
        edge.id === this.selectedEdgeId,
      )
      const path = document.createElementNS(SVG_NS, 'path')
      path.classList.add('canvas-edge__line')
      path.setAttribute('d', d)
      applyCanvasColor(path, edge.color)
      if ((edge.toEnd ?? 'arrow') === 'arrow')
        path.setAttribute('marker-end', `url(#${markerId})`)
      if (edge.fromEnd === 'arrow')
        path.setAttribute('marker-start', `url(#${markerId})`)
      const hit = document.createElementNS(SVG_NS, 'path')
      hit.classList.add('canvas-edge__hit')
      hit.setAttribute('d', d)
      hit.addEventListener('click', (event) => {
        event.stopPropagation()
        this.select(null, edge.id)
      })
      group.append(path, hit)
      if (edge.label) {
        const fromPoint = edgePoint(from, edge.fromSide, to)
        const toPoint = edgePoint(to, edge.toSide, from)
        const label = document.createElementNS(SVG_NS, 'text')
        label.classList.add('canvas-edge__label')
        label.setAttribute('x', String((fromPoint.x + toPoint.x) / 2))
        label.setAttribute('y', String((fromPoint.y + toPoint.y) / 2 - 6))
        label.textContent = edge.label
        group.appendChild(label)
      }
      this.edgesEl.appendChild(group)
    }
  }

  private addTextNode(): void {
    const document = this.document
    if (!document) return
    const point = this.insertionPoint(260, 160)
    const node = createCanvasTextNode(point.x, point.y)
    document.nodes.push(node)
    this.markDocumentChanged()
    this.renderDocument()
    this.select(node.id, null)
    this.nodeElements.get(node.id)?.querySelector('textarea')?.focus()
  }

  private addFileNode(): void {
    const document = this.document
    if (!document) return
    const file = window.prompt('输入 Vault 内的文件路径')?.trim()
    if (!file) return
    if (this.app.vault.getEntry(file)?.kind !== 'file') {
      new Notice(`文件不存在：${file}`)
      return
    }
    const point = this.insertionPoint(300, 180)
    const node = createCanvasFileNode(file, point.x, point.y)
    document.nodes.push(node)
    this.markDocumentChanged()
    this.renderDocument()
    this.select(node.id, null)
  }

  private addGroupNode(): void {
    const document = this.document
    if (!document) return
    const point = this.insertionPoint(420, 280)
    const node = createCanvasGroupNode(point.x, point.y)
    document.nodes.unshift(node)
    this.markDocumentChanged()
    this.renderDocument()
    this.select(node.id, null)
  }

  private addLinkNode(): void {
    const document = this.document
    if (!document) return
    const url = window.prompt('输入网页地址')?.trim()
    if (!url) return
    try {
      new URL(url)
    } catch {
      new Notice(`网页地址无效：${url}`)
      return
    }
    const point = this.insertionPoint(300, 140)
    const node = createCanvasLinkNode(url, point.x, point.y)
    document.nodes.push(node)
    this.markDocumentChanged()
    this.renderDocument()
    this.select(node.id, null)
  }

  private acceptConnectionNode(nodeId: string): void {
    const document = this.document
    if (!document) return
    if (!this.connectingFrom) {
      this.connectingFrom = nodeId
      this.select(nodeId, null)
      this.updateSelectionClasses()
      return
    }
    if (this.connectingFrom !== nodeId) {
      document.edges.push(createCanvasEdge(this.connectingFrom, nodeId))
      this.markDocumentChanged()
    }
    this.connectingFrom = null
    this.connectionMode = false
    this.updateConnectionButton()
    this.renderEdges()
    this.updateSelectionClasses()
  }

  private deleteSelection(): void {
    const document = this.document
    if (!document) return
    if (this.selectedNodeId) {
      const nodeId = this.selectedNodeId
      document.nodes = document.nodes.filter((node) => node.id !== nodeId)
      document.edges = document.edges.filter(
        (edge) => edge.fromNode !== nodeId && edge.toNode !== nodeId,
      )
      this.selectedNodeId = null
      this.connectingFrom = null
      this.markDocumentChanged()
      this.renderDocument()
      return
    }
    if (this.selectedEdgeId) {
      const edgeId = this.selectedEdgeId
      document.edges = document.edges.filter((edge) => edge.id !== edgeId)
      this.selectedEdgeId = null
      this.markDocumentChanged()
      this.renderEdges()
    }
  }

  private select(nodeId: string | null, edgeId: string | null): void {
    this.selectedNodeId = nodeId
    this.selectedEdgeId = edgeId
    this.updateSelectionClasses()
    this.renderEdges()
  }

  private updateSelectionClasses(): void {
    for (const [id, element] of this.nodeElements) {
      element.classList.toggle('canvas-node--selected', id === this.selectedNodeId)
      element.classList.toggle('canvas-node--connecting', id === this.connectingFrom)
    }
  }

  private updateConnectionButton(): void {
    this.connectButton.classList.toggle(
      'canvas-toolbar__button--active',
      this.connectionMode,
    )
    this.connectButton.setAttribute('aria-pressed', String(this.connectionMode))
  }

  private markDocumentChanged(): void {
    if (!this.document) return
    this.source = serializeCanvasDocument(this.document)
    this.requestSave(700)
  }

  private insertionPoint(width: number, height: number): { x: number; y: number } {
    return {
      x: (this.viewportEl.clientWidth / 2 - this.viewport.x) /
          this.viewport.zoom - width / 2,
      y: (this.viewportEl.clientHeight / 2 - this.viewport.y) /
          this.viewport.zoom - height / 2,
    }
  }

  private setZoom(zoom: number): void {
    const rect = this.viewportEl.getBoundingClientRect()
    this.zoomAt(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
      zoom,
    )
    this.persistViewportState()
  }

  private zoomAt(clientX: number, clientY: number, zoom: number): void {
    const rect = this.viewportEl.getBoundingClientRect()
    const nextZoom = clamp(zoom, 0.2, 4)
    const localX = clientX - rect.left
    const localY = clientY - rect.top
    const canvasX = (localX - this.viewport.x) / this.viewport.zoom
    const canvasY = (localY - this.viewport.y) / this.viewport.zoom
    this.viewport.zoom = nextZoom
    this.viewport.x = localX - canvasX * nextZoom
    this.viewport.y = localY - canvasY * nextZoom
    this.updateTransform()
  }

  private fitCanvas(): void {
    const nodes = this.document?.nodes ?? []
    if (nodes.length === 0) {
      this.viewport = { x: 80, y: 64, zoom: 1 }
    } else {
      const minX = Math.min(...nodes.map((node) => node.x))
      const minY = Math.min(...nodes.map((node) => node.y))
      const maxX = Math.max(...nodes.map((node) => node.x + node.width))
      const maxY = Math.max(...nodes.map((node) => node.y + node.height))
      const width = Math.max(1, maxX - minX)
      const height = Math.max(1, maxY - minY)
      const zoom = clamp(
        Math.min(
          (this.viewportEl.clientWidth - 96) / width,
          (this.viewportEl.clientHeight - 96) / height,
        ),
        0.2,
        1.5,
      )
      this.viewport = {
        zoom,
        x: (this.viewportEl.clientWidth - width * zoom) / 2 - minX * zoom,
        y: (this.viewportEl.clientHeight - height * zoom) / 2 - minY * zoom,
      }
    }
    this.updateTransform()
    this.persistViewportState()
  }

  private updateTransform(): void {
    if (!this.stageEl) return
    this.stageEl.style.transform =
      `translate(${this.viewport.x}px, ${this.viewport.y}px) ` +
      `scale(${this.viewport.zoom})`
  }

  private persistViewportState(): void {
    if (this.viewportStateTimer !== null)
      window.clearTimeout(this.viewportStateTimer)
    this.viewportStateTimer = window.setTimeout(() => {
      this.viewportStateTimer = null
      this.leaf.setViewData(this.getState())
    }, 180)
  }

  private showMessage(message: string): void {
    this.messageEl.textContent = message
    this.messageEl.hidden = false
    this.viewportEl.hidden = true
  }

  private hideMessage(): void {
    this.messageEl.hidden = true
    this.viewportEl.hidden = false
  }
}

function edgePath(from: CanvasNode, to: CanvasNode, edge: CanvasEdge): string {
  const start = edgePoint(from, edge.fromSide, to)
  const end = edgePoint(to, edge.toSide, from)
  const distance = Math.max(48, Math.hypot(end.x - start.x, end.y - start.y) * 0.35)
  const startControl = controlPoint(start, edge.fromSide ?? inferSide(from, to), distance)
  const endControl = controlPoint(end, edge.toSide ?? inferSide(to, from), distance)
  return `M ${start.x} ${start.y} C ${startControl.x} ${startControl.y}, ` +
    `${endControl.x} ${endControl.y}, ${end.x} ${end.y}`
}

function edgePoint(
  node: CanvasNode,
  side: CanvasSide | undefined,
  other: CanvasNode,
): { x: number; y: number } {
  switch (side ?? inferSide(node, other)) {
    case 'top':
      return { x: node.x + node.width / 2, y: node.y }
    case 'right':
      return { x: node.x + node.width, y: node.y + node.height / 2 }
    case 'bottom':
      return { x: node.x + node.width / 2, y: node.y + node.height }
    case 'left':
      return { x: node.x, y: node.y + node.height / 2 }
  }
}

function inferSide(node: CanvasNode, other: CanvasNode): CanvasSide {
  const dx = other.x + other.width / 2 - (node.x + node.width / 2)
  const dy = other.y + other.height / 2 - (node.y + node.height / 2)
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left'
  return dy >= 0 ? 'bottom' : 'top'
}

function controlPoint(
  point: { x: number; y: number },
  side: CanvasSide,
  distance: number,
): { x: number; y: number } {
  if (side === 'left') return { x: point.x - distance, y: point.y }
  if (side === 'right') return { x: point.x + distance, y: point.y }
  if (side === 'top') return { x: point.x, y: point.y - distance }
  return { x: point.x, y: point.y + distance }
}

function applyCanvasColor(element: Element, color: string | undefined): void {
  if (!color) return
  element.setAttribute('data-canvas-color', color)
  if (/^#[\da-f]{6}$/i.test(color))
    (element as HTMLElement | SVGElement).style.setProperty('--canvas-color', color)
}

function isCanvasObject(target: EventTarget | null): boolean {
  return target instanceof Element &&
    target.closest('.canvas-node, .canvas-edge__hit') !== null
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  return target instanceof Element &&
    target.closest('textarea, input, button, a, .canvas-node__resize') !== null
}

function isTextInput(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
