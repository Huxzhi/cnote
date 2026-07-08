import type {
  Workspace,
  PaneNode,
  SplitNode,
  TabsNode,
  RegionKind,
  SidebarKind,
} from './workspace.ts';
import { clamp, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH } from './workspace.ts';

const MIN_PANE_FRACTION = 0.1;

// =====================================================================
// 挂载 — 构建静态骨架，订阅 layout-change 做全量重渲染
// =====================================================================

export function mountViews(ws: Workspace, container: HTMLElement): void {
  container.innerHTML = '';
  const shell = div('workspace');
  const ribbonEl = div('workspace-ribbon');
  const leftEl = div('workspace-region workspace-region--left');
  const mainEl = div('workspace-region workspace-region--main');
  const rightEl = div('workspace-region workspace-region--right');
  const statusEl = div('workspace-statusbar');
  const switcher = createSwitcher(ws);
  shell.append(ribbonEl, leftEl, mainEl, rightEl, statusEl, switcher.el);
  container.appendChild(shell);

  const render = () => {
    renderRibbon(ws, ribbonEl, switcher);
    renderRegion(ws, leftEl, 'left');
    renderRegion(ws, mainEl, 'main');
    renderRegion(ws, rightEl, 'right');
    renderStatusBar(ws, statusEl);
    switcher.render();
  };
  ws.on('layout-change', render);
  render();
}

function div(className: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = className;
  return el;
}

// =====================================================================
// Ribbon — 内置图标 + 右键隐藏
// =====================================================================

interface SwitcherHandle {
  el: HTMLElement;
  toggle(): void;
  render(): void;
}

function renderRibbon(ws: Workspace, root: HTMLElement, switcher: SwitcherHandle): void {
  root.innerHTML = '';
  const hidden = ws.getRibbonHiddenItems();
  const items = [
    { id: 'toggle-left-sidebar', label: '«', title: '折叠/展开左侧栏', onClick: () => ws.toggleSidebar('left') },
    { id: 'workspaces', label: 'W', title: '工作区', onClick: () => switcher.toggle() },
  ];
  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'workspace-ribbon__icon';
    btn.title = item.title;
    btn.textContent = item.label;
    btn.hidden = Boolean(hidden[item.id]);
    btn.addEventListener('click', item.onClick);
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      ws.setRibbonItemHidden(item.id, true);
    });
    if (item.id === 'workspaces') btn.setAttribute('data-workspace-switcher-toggle', '');
    root.appendChild(btn);
  }
}

// =====================================================================
// Region — 折叠 / 侧栏拖宽 / 主区右缘折叠钮
// =====================================================================

function renderRegion(ws: Workspace, root: HTMLElement, kind: RegionKind): void {
  const state = ws.getRegionState(kind);
  root.innerHTML = '';
  if (kind !== 'main') {
    root.classList.toggle('workspace-region--collapsed', state.collapsed);
    root.style.setProperty('--region-width', `${state.width}px`);
  }
  const body = div('workspace-region__body');
  const pane = renderPane(ws, kind, state.root);
  pane.classList.add('pane-split__child');
  pane.style.flexBasis = '100%';
  const tree = div('pane-tree');
  tree.appendChild(pane);
  body.appendChild(tree);
  root.appendChild(body);

  if (kind === 'main') {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'workspace-main-right-toggle';
    toggle.title = '折叠/展开右侧栏';
    toggle.textContent = '»';
    toggle.addEventListener('click', () => ws.toggleSidebar('right'));
    root.appendChild(toggle);
  } else {
    const resizer = div('workspace-region__resizer');
    resizer.addEventListener('pointerdown', (e) =>
      startSidebarResize(ws, kind as SidebarKind, root, resizer, e),
    );
    root.appendChild(resizer);
  }
}

function startSidebarResize(
  ws: Workspace,
  kind: SidebarKind,
  regionEl: HTMLElement,
  resizer: HTMLElement,
  event: PointerEvent,
): void {
  event.preventDefault();
  resizer.setPointerCapture(event.pointerId);
  resizer.classList.add('workspace-region__resizer--active');
  const startX = event.clientX;
  const startWidth = ws.getRegionState(kind).width;
  let finalWidth = startWidth;

  const onMove = (e: PointerEvent) => {
    const delta = kind === 'left' ? e.clientX - startX : startX - e.clientX;
    finalWidth = clamp(startWidth + delta, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH);
    // 拖拽过程只更新 CSS 变量做预览，pointerup 时才提交一次
    regionEl.style.setProperty('--region-width', `${finalWidth}px`);
  };
  const onUp = () => {
    resizer.classList.remove('workspace-region__resizer--active');
    resizer.releasePointerCapture(event.pointerId);
    resizer.removeEventListener('pointermove', onMove);
    resizer.removeEventListener('pointerup', onUp);
    ws.setSidebarWidth(kind, finalWidth);
  };
  resizer.addEventListener('pointermove', onMove);
  resizer.addEventListener('pointerup', onUp);
}

// =====================================================================
// Pane — 递归渲染 split / tabs
// =====================================================================

function renderPane(ws: Workspace, kind: RegionKind, node: PaneNode): HTMLElement {
  return node.type === 'split' ? renderSplit(ws, kind, node) : renderTabs(ws, node);
}

function renderSplit(ws: Workspace, kind: RegionKind, node: SplitNode): HTMLElement {
  const el = div(`pane-split pane-split--${node.direction}`);
  node.children.forEach((child, index) => {
    const childEl = renderPane(ws, kind, child);
    childEl.classList.add('pane-split__child');
    childEl.style.flexBasis = `${node.sizes[index] * 100}%`;
    el.appendChild(childEl);
    if (index < node.children.length - 1) {
      const handle = div(`pane-split__handle pane-split__handle--${node.direction}`);
      handle.addEventListener('pointerdown', (e) => startSplitResize(ws, kind, node, index, handle, e));
      el.appendChild(handle);
    }
  });
  return el;
}

// 拖动过程每帧走 store 的瞬时提交（persist=false）触发全量重渲染，把手元素
// 随之销毁；监听器因此挂在 document 上——document 不会被重建，事件不丢。
function startSplitResize(
  ws: Workspace,
  kind: RegionKind,
  split: SplitNode,
  index: number,
  handle: HTMLElement,
  event: PointerEvent,
): void {
  event.preventDefault();
  const containerEl = handle.parentElement;
  if (!containerEl) return;
  const rect = containerEl.getBoundingClientRect();
  const containerSize = split.direction === 'horizontal' ? rect.width : rect.height;
  const startPos = split.direction === 'horizontal' ? event.clientX : event.clientY;
  const startSizes = [...split.sizes];
  const a = index;
  const b = index + 1;
  let lastSizes = startSizes;
  handle.classList.add('pane-split__handle--active');

  const onMove = (e: PointerEvent) => {
    const pos = split.direction === 'horizontal' ? e.clientX : e.clientY;
    const deltaFraction = (pos - startPos) / containerSize;
    const pairTotal = startSizes[a] + startSizes[b];
    const newA = clamp(startSizes[a] + deltaFraction, MIN_PANE_FRACTION, pairTotal - MIN_PANE_FRACTION);
    const sizes = [...startSizes];
    sizes[a] = newA;
    sizes[b] = pairTotal - newA;
    lastSizes = sizes;
    ws.resizeSplitIn(kind, split.id, sizes, false);
  };
  const onUp = () => {
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    ws.resizeSplitIn(kind, split.id, lastSizes, true);
  };
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
}

function renderTabs(ws: Workspace, node: TabsNode): HTMLElement {
  const container = div('pane-tabs');
  const strip = div('pane-tabs__strip');

  for (const leaf of node.children) {
    const tabEl = div('pane-tabs__tab');
    tabEl.classList.toggle('pane-tabs__tab--active', leaf.id === node.activeId);
    tabEl.addEventListener('click', () => ws.setActiveLeaf(leaf.id));

    const titleEl = document.createElement('span');
    titleEl.textContent = leaf.view.title;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'pane-tabs__tab-close';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      ws.closeLeaf(leaf.id);
    });

    tabEl.append(titleEl, closeBtn);
    strip.appendChild(tabEl);
  }

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'pane-tabs__add';
  addBtn.textContent = '+';
  addBtn.title = '新建占位标签页';
  addBtn.addEventListener('click', () => ws.addPlaceholderLeaf(node.id));
  strip.appendChild(addBtn);

  const content = div('pane-tabs__content');
  const activeLeaf = node.children.find((leaf) => leaf.id === node.activeId);
  if (activeLeaf) {
    const instance = ws.getOrCreateViewInstance(activeLeaf.id);
    if (instance) {
      // 视图实例的 el 是缓存复用的：布局 DOM 每次全量重建，但这里只是把
      // 同一个元素重新挂进来，编辑器内部状态不丢。
      content.appendChild(instance.el);
    } else {
      content.textContent = `占位内容区 - "${activeLeaf.view.title}" 尚未接入编辑器`;
    }
  } else {
    content.textContent = '没有打开的标签页';
  }

  container.append(strip, content);
  return container;
}

// =====================================================================
// 状态栏
// =====================================================================

function renderStatusBar(ws: Workspace, root: HTMLElement): void {
  const text = ws.getStatusText();
  root.innerHTML = '';
  const left = div('workspace-statusbar__left');
  left.textContent = text.left;
  const right = div('workspace-statusbar__right');
  right.textContent = text.right;
  root.append(left, right);
}

// =====================================================================
// 工作区切换器弹层
// =====================================================================

function createSwitcher(ws: Workspace): SwitcherHandle {
  let isOpen = false;
  const root = div('workspace-switcher');
  root.style.display = 'none';

  const list = div('workspace-switcher__list');
  const form = div('workspace-switcher__form');
  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = '新工作区名称';
  input.className = 'workspace-switcher__input';
  const createBtn = document.createElement('button');
  createBtn.type = 'button';
  createBtn.textContent = '新建';
  createBtn.className = 'workspace-switcher__create';
  const error = div('workspace-switcher__error');
  form.append(input, createBtn);
  root.append(list, form, error);

  function open(): void {
    isOpen = true;
    root.style.display = 'block';
    error.textContent = '';
    renderList();
  }
  function close(): void {
    isOpen = false;
    root.style.display = 'none';
  }

  createBtn.addEventListener('click', () => {
    const name = input.value.trim();
    if (!name) {
      error.textContent = '名称不能为空';
      return;
    }
    if (ws.getWorkspaceNames().includes(name)) {
      error.textContent = '该名称已存在';
      return;
    }
    ws.addWorkspace(name);
    input.value = '';
    close();
  });

  document.addEventListener('click', (e) => {
    if (!isOpen) return;
    const target = e.target as HTMLElement;
    if (!root.contains(target) && !target.closest('[data-workspace-switcher-toggle]')) {
      close();
    }
  });

  function renderList(): void {
    list.innerHTML = '';
    const names = ws.getWorkspaceNames();
    const active = ws.getActiveWorkspaceName();
    for (const name of names) {
      const row = div('workspace-switcher__row');
      row.classList.toggle('workspace-switcher__row--active', name === active);
      const label = document.createElement('span');
      label.className = 'workspace-switcher__row-label';
      label.textContent = name;
      label.addEventListener('click', () => {
        ws.switchWorkspace(name);
        close();
      });
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'workspace-switcher__row-delete';
      del.textContent = '×';
      del.disabled = names.length <= 1;
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        ws.deleteWorkspace(name);
      });
      row.append(label, del);
      list.appendChild(row);
    }
  }

  return {
    el: root,
    toggle() {
      if (isOpen) close();
      else open();
    },
    render() {
      if (isOpen) renderList();
    },
  };
}
