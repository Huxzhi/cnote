import type { IconNode } from 'lucide'
import {
  createElement as createLucideElement,
  File,
  Folder,
  Layers,
  Link2,
  List,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pin,
  PinOff,
  Search,
  SplitSquareHorizontal,
  X,
} from 'lucide'
import { Menu } from '../components/Menu.ts'
import type { DragManager } from '../drag/DragManager.ts'
import {
  attachContentDropTarget,
  attachStripDropTarget,
  makeTabDraggable,
} from './interactions.ts'
import { startSidebarResize, startSplitResize } from './interactions.ts'
import type {
  PaneNode,
  LeafNode,
  RegionKind,
  SidebarKind,
  SplitNode,
  TabsNode,
} from './model.ts'
import type { RibbonAction, Workspace } from './workspace.ts'

function icon(node: IconNode): SVGElement {
  const el = createLucideElement(node)
  el.setAttribute('width', '16')
  el.setAttribute('height', '16')
  return el
}

const paneElements = new WeakMap<Workspace, Map<string, HTMLElement>>()

function paneElement(ws: Workspace, id: string, className: string): HTMLElement {
  let elements = paneElements.get(ws)
  if (!elements) paneElements.set(ws, elements = new Map())
  let element = elements.get(id)
  if (!element) elements.set(id, element = div(className))
  element.className = className
  return element
}

/** Leave matching nodes connected, especially iframe browsing contexts. */
function reconcileChildren(parent: HTMLElement, children: HTMLElement[]): void {
  for (const child of [...parent.children]) {
    if (!children.includes(child as HTMLElement)) child.remove()
  }
  children.forEach((child, index) => {
    const current = parent.children[index] ?? null
    if (current !== child) parent.insertBefore(child, current)
  })
}

// =====================================================================
// 挂载 — 保留内容节点，订阅 layout-change 更新布局和标签栏
// =====================================================================

export function mountWorkspace(
  ws: Workspace,
  container: HTMLElement,
  dragManager: DragManager,
): () => void {
  container.innerHTML = ''
  const shell = div('workspace')
  // body = flex 的控制范围：ribbon / left / main / right 四个并排
  const bodyEl = div('workspace-body')
  const ribbonEl = div('workspace-ribbon')
  const leftEl = div('workspace-region workspace-region--left')
  const mainEl = div('workspace-region workspace-region--main')
  const rightEl = div('workspace-region workspace-region--right')
  const statusEl = div('workspace-statusbar')
  const switcher = createSwitcher(ws)
  bodyEl.append(ribbonEl, leftEl, mainEl, rightEl)
  // 状态栏属于整个 Workspace 壳层，固定在应用窗口最右下角。
  shell.append(bodyEl, statusEl, switcher.el)
  container.appendChild(shell)

  // 局部重渲染：按 layout-change 携带的变更范围只更新受影响的部分。
  // 折叠左侧栏只动 left 的 DOM（外加 ribbon 图标翻转），主区元素不被触碰，
  // 靠 flex 自动占满空出的宽度。
  const render = (change?: { parts: readonly string[] | 'all' }) => {
    const parts = change?.parts ?? 'all'
    const has = (p: string) => parts === 'all' || parts.includes(p)
    if (has('ribbon')) renderRibbon(ws, ribbonEl, switcher)
    if (has('left')) renderRegion(dragManager, ws, leftEl, 'left')
    if (has('main')) {
      renderRegion(dragManager, ws, mainEl, 'main')
    }
    if (has('right')) renderRegion(dragManager, ws, rightEl, 'right')
    if (has('statusbar')) renderStatusBar(ws, statusEl)
    switcher.render()
    const live = new Set<string>()
    const visit = (node: PaneNode) => {
      live.add(node.id)
      if (node.type === 'split') node.children.forEach(visit)
    }
    for (const kind of ['left', 'main', 'right'] as const) visit(ws.getRegionState(kind).root)
    for (const id of paneElements.get(ws)?.keys() ?? [])
      if (!live.has(id)) paneElements.get(ws)!.delete(id)
  }
  const unwatchLayout = ws.on('layout-change', render)
  render()
  return () => {
    unwatchLayout()
    switcher.dispose()
    shell.remove()
    paneElements.delete(ws)
  }
}

function div(className: string): HTMLDivElement {
  const el = document.createElement('div')
  el.className = className
  return el
}

// =====================================================================
// Ribbon — 内置图标 + 右键隐藏
// =====================================================================

interface SwitcherHandle {
  el: HTMLElement
  toggle(): void
  render(): void
  dispose(): void
}

function renderRibbon(
  ws: Workspace,
  root: HTMLElement,
  switcher: SwitcherHandle,
): void {
  root.innerHTML = ''
  const bottomActions = div('workspace-ribbon__bottom')
  const hidden = ws.getRibbonHiddenItems()
  const leftCollapsed = ws.getRegionState('left').collapsed
  const builtins = [
    {
      id: 'toggle-left-sidebar',
      icon: leftCollapsed ? PanelLeftOpen : PanelLeftClose,
      title: '折叠/展开左侧栏',
      onClick: () => ws.toggleSidebar('left'),
    },
    {
      id: 'workspaces',
      icon: Layers,
      title: '工作区',
      onClick: () => switcher.toggle(),
    },
  ]
  const actions = ws.getRibbonActions()
  const topActions = actions.filter((action) => action.position !== 'bottom')
  const bottomRibbonActions = actions
    .filter((action) => action.position === 'bottom')
    .toReversed()
  const appendAction = (item: RibbonAction, target: HTMLElement) => {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'workspace-ribbon__icon'
    btn.title = item.title
    btn.appendChild(icon(item.icon))
    btn.hidden = Boolean(hidden[item.id])
    btn.addEventListener('click', item.onClick)
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      ws.setRibbonItemHidden(item.id, true)
    })
    if (item.id === 'workspaces')
      btn.setAttribute('data-workspace-switcher-toggle', '')
    target.appendChild(btn)
  }
  for (const item of [...builtins, ...topActions]) appendAction(item, root)
  for (const item of bottomRibbonActions) appendAction(item, bottomActions)
  root.appendChild(bottomActions)
}

// =====================================================================
// Region — 折叠 / 侧栏拖宽 / 主区右缘折叠钮
// =====================================================================

function renderRegion(
  dragManager: DragManager,
  ws: Workspace,
  root: HTMLElement,
  kind: RegionKind,
): void {
  const state = ws.getRegionState(kind)
  if (kind !== 'main') {
    root.classList.toggle('workspace-region--collapsed', state.collapsed)
    root.style.setProperty('--region-width', `${state.width}px`)
  }
  let body = root.querySelector<HTMLElement>(':scope > .workspace-region__body')
  if (!body) {
    body = div('workspace-region__body')
    body.appendChild(div('pane-tree'))
    root.appendChild(body)
  }
  // 右侧栏折叠钮放在主区最右上角那个 tab 组的标签条末端（对齐 Obsidian）
  const topRightTabsId = kind === 'main' ? findTopRightTabsId(state.root) : null
  const pane = renderPane(
    dragManager,
    ws,
    kind,
    state.root,
    topRightTabsId,
  )
  pane.classList.add('pane-split__child')
  pane.style.flexBasis = '100%'
  const tree = body.firstElementChild as HTMLElement
  reconcileChildren(tree, [pane])

  if (kind !== 'main' && !root.querySelector(':scope > .workspace-region__resizer')) {
    const resizer = div('workspace-region__resizer')
    resizer.addEventListener('pointerdown', (e) =>
      startSidebarResize(ws, kind as SidebarKind, root, resizer, e),
    )
    root.appendChild(resizer)
  }
}

// 视觉上位于主区右上角的 tabs 组：横向 split 取最后一个子节点，纵向取第一个
function findTopRightTabsId(node: PaneNode): string {
  if (node.type === 'tabs') return node.id
  const child =
    node.direction === 'horizontal'
      ? node.children[node.children.length - 1]
      : node.children[0]
  return findTopRightTabsId(child)
}

// =====================================================================
// Pane — 递归渲染 split / tabs
// =====================================================================

function renderPane(
  dragManager: DragManager,
  ws: Workspace,
  kind: RegionKind,
  node: PaneNode,
  topRightTabsId: string | null,
): HTMLElement {
  return node.type === 'split'
    ? renderSplit(dragManager, ws, kind, node, topRightTabsId)
    : renderTabs(dragManager, ws, kind, node, node.id === topRightTabsId)
}

function renderSplit(
  dragManager: DragManager,
  ws: Workspace,
  kind: RegionKind,
  node: SplitNode,
  topRightTabsId: string | null,
): HTMLElement {
  const el = paneElement(ws, node.id, `pane-split pane-split--${node.direction}`)
  const children: HTMLElement[] = []
  node.children.forEach((child, index) => {
    const childEl = renderPane(
      dragManager,
      ws,
      kind,
      child,
      topRightTabsId,
    )
    childEl.classList.add('pane-split__child')
    childEl.style.flexBasis = `${node.sizes[index] * 100}%`
    children.push(childEl)
    if (index < node.children.length - 1) {
      const handle = div(
        `pane-split__handle pane-split__handle--${node.direction}`,
      )
      handle.addEventListener('pointerdown', (e) =>
        startSplitResize(ws, kind, node, index, handle, e),
      )
      children.push(handle)
    }
  })
  reconcileChildren(el, children)
  return el
}

function renderTabs(
  dragManager: DragManager,
  ws: Workspace,
  kind: RegionKind,
  node: TabsNode,
  showRightToggle: boolean,
): HTMLElement {
  const container = paneElement(ws, node.id, 'pane-tabs')
  container.classList.toggle('pane-tabs--sidebar', kind !== 'main')
  let bar = container.querySelector<HTMLElement>(':scope > .pane-tabs__bar')
  if (!bar) {
    bar = div('pane-tabs__bar')
    const strip = div('pane-tabs__strip')
    attachHorizontalWheelScroll(strip)
    bar.appendChild(strip)
    container.prepend(bar)
  }
  const strip = bar.querySelector<HTMLElement>('.pane-tabs__strip')!
  const scrollLeft = strip.scrollLeft
  const existingTabs = new Map([...strip.querySelectorAll<HTMLElement>('.pane-tabs__tab')]
    .map(tab => [tab.dataset.leafId, tab]))
  const tabs: HTMLElement[] = []

  for (const leaf of node.children) {
    const tabEl = existingTabs.get(leaf.id) ?? createTab(ws, kind, leaf, leaf.id === node.activeId)
    tabEl.dataset.leafId = leaf.id
    tabEl.classList.toggle('pane-tabs__tab--active', leaf.id === node.activeId)
    tabEl.setAttribute('aria-selected', String(leaf.id === node.activeId))
    const title = ws.getViewOfLeaf(leaf.id)?.getDisplayText() ?? leaf.view.title
    tabEl.title = title
    const titleEl = tabEl.querySelector('.pane-tabs__tab-title')!
    if (titleEl.textContent !== title) titleEl.textContent = title
    const iconEl = tabEl.querySelector('.pane-tabs__tab-icon')
    const iconKey = JSON.stringify([leaf.view.type, leaf.view.title, ws.getViewIcon(leaf.view.type)])
    if (iconEl && tabEl.dataset.iconKey !== iconKey) {
      iconEl.replaceChildren(icon(ws.getViewIcon(leaf.view.type) ?? fallbackTabIcon(leaf)))
      tabEl.dataset.iconKey = iconKey
    }
    makeTabDraggable(dragManager, tabEl, leaf.id)
    tabs.push(tabEl)
  }

  attachStripDropTarget(dragManager, ws, strip, node)

  let addBtn = strip.querySelector<HTMLButtonElement>('.pane-tabs__add')
  if (!addBtn) {
    addBtn = document.createElement('button')
    addBtn.type = 'button'
    addBtn.className = 'pane-tabs__add'
    addBtn.textContent = '+'
    addBtn.title = '新建占位标签页'
    addBtn.addEventListener('click', () => ws.addPlaceholderLeaf(node.id))
  }
  reconcileChildren(strip, [...tabs, addBtn])
  strip.scrollLeft = scrollLeft

  if (showRightToggle) {
    const rightCollapsed = ws.getRegionState('right').collapsed
    let toggle = bar.querySelector<HTMLButtonElement>('.pane-tabs__right-toggle')
    if (!toggle) {
      toggle = document.createElement('button')
      toggle.type = 'button'
      toggle.className = 'pane-tabs__right-toggle'
      toggle.title = '折叠/展开右侧栏'
      toggle.addEventListener('click', () => ws.toggleSidebar('right'))
      bar.appendChild(toggle)
    }
    if (toggle.dataset.collapsed !== String(rightCollapsed)) {
      toggle.replaceChildren(icon(rightCollapsed ? PanelRightOpen : PanelRightClose))
      toggle.dataset.collapsed = String(rightCollapsed)
    }
  } else {
    bar.querySelector('.pane-tabs__right-toggle')?.remove()
  }

  let content = container.querySelector<HTMLElement>(':scope > .pane-tabs__content')
  if (!content) {
    content = div('pane-tabs__content')
    container.appendChild(content)
    const focusLeaf = () => {
      const id = content!.dataset.activeLeaf
      if (id) ws.setActiveLeaf(id)
    }
    content.addEventListener('pointerdown', focusLeaf)
    content.addEventListener('focusin', focusLeaf)
  }
  content.querySelector(':scope > .pane-tabs__drop-overlay')?.remove()
  attachContentDropTarget(dragManager, ws, content, node)
  const activeLeaf = node.children.find((leaf) => leaf.id === node.activeId)
  content.dataset.activeLeaf = activeLeaf?.id ?? ''
  if (activeLeaf) {
    const leaf = ws.getOrCreateRuntimeLeaf(activeLeaf.id)!
    const leafContent = leaf.containerEl
    leafContent.setAttribute('aria-label', activeLeaf.view.title)
    const instance = ws.getOrCreateViewInstance(activeLeaf.id)
    if (instance) {
      leaf.setView(instance)
    } else {
      leafContent.textContent = `占位内容区 - "${activeLeaf.view.title}" 尚未接入编辑器`
    }
    if (leafContent.parentElement !== content) content.appendChild(leafContent)
  }
  const ids = new Set(node.children.map(leaf => leaf.id))
  for (const child of [...content.children] as HTMLElement[]) {
    if (!child.classList.contains('workspace-leaf-content')) continue
    if (!ids.has(child.dataset.leafId ?? '')) { child.remove(); continue }
    child.hidden = child.dataset.leafId !== activeLeaf?.id
    child.inert = child.hidden
    child.setAttribute('aria-hidden', String(child.hidden))
  }
  content.dataset.empty = String(!activeLeaf)

  return container
}

/** 标签 chrome 只依赖持久化 Leaf 元数据，不会实例化后台 View。 */
function createTab(
  ws: Workspace,
  kind: RegionKind,
  leaf: LeafNode,
  active: boolean,
): HTMLElement {
  const tabEl = div('pane-tabs__tab')
  tabEl.classList.toggle('pane-tabs__tab--active', active)
  tabEl.tabIndex = 0
  tabEl.setAttribute('role', 'tab')
  tabEl.setAttribute('aria-selected', String(active))
  const title =
    ws.getViewOfLeaf(leaf.id)?.getDisplayText() ?? leaf.view.title
  tabEl.title = title
  const titleEl = document.createElement('span')
  titleEl.className = 'pane-tabs__tab-title'
  titleEl.textContent = title
  if (kind !== 'main') {
    const iconEl = document.createElement('span')
    iconEl.className = 'pane-tabs__tab-icon'
    iconEl.appendChild(
      icon(ws.getViewIcon(leaf.view.type) ?? fallbackTabIcon(leaf)),
    )
    tabEl.appendChild(iconEl)
  }
  const closeBtn = document.createElement('button')
  closeBtn.type = 'button'
  closeBtn.className = 'pane-tabs__tab-close'
  closeBtn.textContent = '×'
  closeBtn.addEventListener('click', (event) => {
    event.stopPropagation()
    ws.closeLeaf(leaf.id)
  })
  tabEl.addEventListener('click', () => ws.setActiveLeaf(leaf.id))
  tabEl.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    ws.setActiveLeaf(leaf.id)
  })
  tabEl.addEventListener('contextmenu', (event) =>
    showTabMenu(ws, leaf.id, event),
  )
  tabEl.append(titleEl, closeBtn)
  return tabEl
}

function fallbackTabIcon(leaf: LeafNode): IconNode {
  if (leaf.view.type !== 'placeholder') return File
  switch (leaf.view.title) {
    case 'Files':
      return Folder
    case 'Search':
      return Search
    case 'Outline':
      return List
    case 'Backlinks':
      return Link2
    default:
      return File
  }
}

function showTabMenu(
  ws: Workspace,
  leafId: string,
  event: MouseEvent,
): void {
  const leaf = ws.getOrCreateRuntimeLeaf(leafId)
  if (!leaf) return
  const menu = new Menu()
  menu.addItem((item) =>
    item
      .setTitle(leaf.isPinned() ? '取消固定' : '固定标签页')
      .setIcon(leaf.isPinned() ? PinOff : Pin)
      .onClick(() => leaf.setPinned(!leaf.isPinned())),
  )
  if (leaf.canPreview() || leaf.isPreview()) {
    menu.addItem((item) =>
      item
        .setTitle('预览模式')
        .setChecked(leaf.isPreview())
        .onClick(() => leaf.setPreview(!leaf.isPreview())),
    )
  }
  ws.buildTabModeMenu(menu, leaf.id)
  menu.addItem((item) =>
    item
      .setTitle('向右分屏')
      .setIcon(SplitSquareHorizontal)
      .onClick(() => leaf.split('right')),
  )
  leaf.getView()?.populateTabMenu(menu)
  menu.addSeparator()
  menu.addItem((item) =>
    item
      .setTitle('关闭其他页面')
      .setDisabled(!leaf.hasOtherTabs())
      .onClick(() => leaf.closeOtherTabs()),
  )
  menu.addItem((item) =>
    item
      .setTitle('关闭右侧页面')
      .setDisabled(!leaf.hasTabsToRight())
      .onClick(() => leaf.closeTabsToRight()),
  )
  menu.addItem((item) =>
    item
      .setTitle('关闭')
      .setIcon(X)
      .setWarning(true)
      .onClick(() => leaf.close()),
  )
  leaf.buildTabMenu(menu)
  menu.showAtMouseEvent(event)
}

// 标签栏超过宽度时启用水平滚动，并把鼠标滚轮事件映射为水平滚动，避免垂直滚动页面。
function attachHorizontalWheelScroll(strip: HTMLElement): void {
  strip.addEventListener(
    'wheel',
    (e) => {
      if (strip.scrollWidth <= strip.clientWidth) return

      const delta =
        Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
      if (delta === 0) return

      const before = strip.scrollLeft
      strip.scrollLeft += delta
      if (strip.scrollLeft !== before) e.preventDefault()
    },
    { passive: false },
  )
}

// =====================================================================
// 状态栏
// =====================================================================

function renderStatusBar(ws: Workspace, root: HTMLElement): void {
  const text = ws.getStatusText()
  root.innerHTML = ''
  const left = div('workspace-statusbar__left')
  left.textContent = text.left
  const save = div('workspace-statusbar__save')
  save.textContent = text.save
  save.hidden = text.save === ''
  const right = div('workspace-statusbar__right')
  right.textContent = text.right
  root.append(left, save, right)
}

// =====================================================================
// 工作区切换器弹层
// =====================================================================

function createSwitcher(ws: Workspace): SwitcherHandle {
  let isOpen = false
  const root = div('workspace-switcher')
  root.style.display = 'none'

  const list = div('workspace-switcher__list')
  const form = div('workspace-switcher__form')
  const input = document.createElement('input')
  input.type = 'text'
  input.placeholder = '新工作区名称'
  input.className = 'workspace-switcher__input'
  const createBtn = document.createElement('button')
  createBtn.type = 'button'
  createBtn.textContent = '新建'
  createBtn.className = 'workspace-switcher__create'
  const error = div('workspace-switcher__error')
  form.append(input, createBtn)
  root.append(list, form, error)

  function open(): void {
    isOpen = true
    root.style.display = 'block'
    error.textContent = ''
    renderList()
  }
  function close(): void {
    isOpen = false
    root.style.display = 'none'
  }

  createBtn.addEventListener('click', () => {
    const name = input.value.trim()
    if (!name) {
      error.textContent = '名称不能为空'
      return
    }
    if (ws.getWorkspaceNames().includes(name)) {
      error.textContent = '该名称已存在'
      return
    }
    ws.addWorkspace(name)
    input.value = ''
    close()
  })

  const handleDocumentClick = (e: MouseEvent) => {
    if (!isOpen) return
    const target = e.target as HTMLElement
    if (
      !root.contains(target) &&
      !target.closest('[data-workspace-switcher-toggle]')
    ) {
      close()
    }
  }
  document.addEventListener('click', handleDocumentClick)

  function renderList(): void {
    list.innerHTML = ''
    const names = ws.getWorkspaceNames()
    const active = ws.getActiveWorkspaceName()
    for (const name of names) {
      const row = div('workspace-switcher__row')
      row.classList.toggle('workspace-switcher__row--active', name === active)
      const label = document.createElement('span')
      label.className = 'workspace-switcher__row-label'
      label.textContent = name
      label.addEventListener('click', () => {
        ws.switchWorkspace(name)
        close()
      })
      const del = document.createElement('button')
      del.type = 'button'
      del.className = 'workspace-switcher__row-delete'
      del.textContent = '×'
      del.disabled = names.length <= 1
      del.addEventListener('click', (e) => {
        e.stopPropagation()
        ws.deleteWorkspace(name)
      })
      row.append(label, del)
      list.appendChild(row)
    }
  }

  return {
    el: root,
    toggle() {
      if (isOpen) close()
      else open()
    },
    render() {
      if (isOpen) renderList()
    },
    dispose() {
      document.removeEventListener('click', handleDocumentClick)
    },
  }
}
