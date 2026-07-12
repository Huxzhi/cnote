import type { Workspace, TabsNode, SplitNode, RegionKind, SidebarKind, Edge } from './workspace.ts';
import { clamp, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH } from './workspace.ts';

// =====================================================================
// 拖动交互 — tab 拖拽（分屏/重排/跨组）与指针拖动（分屏把手/侧栏拖宽）。
// 只翻译手势并提交到 Workspace，不做常规渲染；DOM 结构由 views.ts 搭建。
// =====================================================================

const DRAG_MIME = 'application/x-cnote-leaf';
const MIN_PANE_FRACTION = 0.1;

interface DragPayload {
  leafId: string;
}

const draggableTabs = new WeakSet<HTMLElement>();

// ----- tab 拖拽（HTML5 Drag and Drop）-----

export function makeTabDraggable(tabEl: HTMLElement, leafId: string): void {
  if (draggableTabs.has(tabEl)) return;
  draggableTabs.add(tabEl);
  tabEl.draggable = true;
  tabEl.addEventListener('dragstart', (e) => {
    e.dataTransfer?.setData(DRAG_MIME, JSON.stringify({ leafId }));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  });
}

// 标签条落点：插入线指示 + 组内重排 / 跨组移动
export function attachStripDropTarget(ws: Workspace, strip: HTMLElement, node: TabsNode): void {
  const insertionLine = document.createElement('div');
  insertionLine.className = 'pane-tabs__insertion-line';
  strip.appendChild(insertionLine);
  let currentInsertIndex: number | null = null;

  strip.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes(DRAG_MIME)) return;
    e.preventDefault();
    const tabEls = Array.from(strip.querySelectorAll<HTMLElement>('.pane-tabs__tab'));
    let index = tabEls.length;
    for (let i = 0; i < tabEls.length; i++) {
      const rect = tabEls[i].getBoundingClientRect();
      if (e.clientX < rect.left + rect.width / 2) {
        index = i;
        break;
      }
    }
    currentInsertIndex = index;
    insertionLine.style.display = 'block';
    const stripRect = strip.getBoundingClientRect();
    let x: number;
    if (tabEls.length === 0) x = 0;
    else if (index >= tabEls.length) x = tabEls[tabEls.length - 1].getBoundingClientRect().right - stripRect.left;
    else x = tabEls[index].getBoundingClientRect().left - stripRect.left;
    insertionLine.style.left = `${x}px`;
  });

  strip.addEventListener('dragleave', () => {
    insertionLine.style.display = 'none';
  });

  strip.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.types.includes(DRAG_MIME)) return;
    e.preventDefault();
    insertionLine.style.display = 'none';
    const raw = e.dataTransfer.getData(DRAG_MIME);
    if (raw && currentInsertIndex !== null) {
      const payload = JSON.parse(raw) as DragPayload;
      ws.moveLeaf(payload.leafId, node.id, currentInsertIndex);
    }
    currentInsertIndex = null;
  });
}

// 内容区落点：边缘 25% 分带 → 分屏；中央 → 并入该组末尾
export function attachContentDropTarget(ws: Workspace, content: HTMLElement, node: TabsNode): void {
  const overlay = document.createElement('div');
  overlay.className = 'pane-tabs__drop-overlay';
  content.appendChild(overlay);
  let currentEdge: Edge | null = null;

  content.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes(DRAG_MIME)) return;
    e.preventDefault();
    const rect = content.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;
    const relY = (e.clientY - rect.top) / rect.height;
    currentEdge =
      relY < 0.25 ? 'top' : relY > 0.75 ? 'bottom' : relX < 0.25 ? 'left' : relX > 0.75 ? 'right' : null;
    overlay.style.display = 'block';
    switch (currentEdge) {
      case 'top':
        overlay.style.inset = '0 0 75% 0';
        break;
      case 'bottom':
        overlay.style.inset = '75% 0 0 0';
        break;
      case 'left':
        overlay.style.inset = '0 75% 0 0';
        break;
      case 'right':
        overlay.style.inset = '0 0 0 75%';
        break;
      default:
        overlay.style.inset = '0';
    }
  });

  content.addEventListener('dragleave', () => {
    overlay.style.display = 'none';
  });

  content.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.types.includes(DRAG_MIME)) return;
    e.preventDefault();
    overlay.style.display = 'none';
    const raw = e.dataTransfer.getData(DRAG_MIME);
    if (raw) {
      const payload = JSON.parse(raw) as DragPayload;
      if (currentEdge === null) {
        // 中央落点 = 并入该组末尾（同组内等价于移到最后）
        ws.moveLeaf(payload.leafId, node.id, node.children.length);
      } else {
        ws.splitLeaf(payload.leafId, node.id, currentEdge);
      }
    }
    currentEdge = null;
  });
}

// ----- 指针拖动（Pointer Events）-----

// 侧栏拖宽：拖拽过程只更新 CSS 变量做预览，pointerup 时才提交一次
export function startSidebarResize(
  ws: Workspace,
  kind: SidebarKind,
  regionEl: HTMLElement,
  resizer: HTMLElement,
  event: PointerEvent,
): void {
  event.preventDefault();
  resizer.setPointerCapture(event.pointerId);
  resizer.classList.add('workspace-region__resizer--active');
  // 拖宽期间禁用折叠用的 width 过渡，宽度即时跟手
  regionEl.classList.add('workspace-region--resizing');
  const startX = event.clientX;
  const startWidth = ws.getRegionState(kind).width;
  let finalWidth = startWidth;

  const onMove = (e: PointerEvent) => {
    const delta = kind === 'left' ? e.clientX - startX : startX - e.clientX;
    finalWidth = clamp(startWidth + delta, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH);
    regionEl.style.setProperty('--region-width', `${finalWidth}px`);
  };
  const onUp = () => {
    resizer.classList.remove('workspace-region__resizer--active');
    regionEl.classList.remove('workspace-region--resizing');
    resizer.releasePointerCapture(event.pointerId);
    resizer.removeEventListener('pointermove', onMove);
    resizer.removeEventListener('pointerup', onUp);
    ws.setSidebarWidth(kind, finalWidth);
  };
  resizer.addEventListener('pointermove', onMove);
  resizer.addEventListener('pointerup', onUp);
}

// 分屏把手：拖动过程每帧走 store 的瞬时提交（persist=false）触发全量重渲染，
// 把手元素随之销毁；监听器因此挂在 document 上——document 不会被重建，事件不丢。
export function startSplitResize(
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
