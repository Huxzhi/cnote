import type { Workspace, TabsNode, SplitNode, RegionKind, SidebarKind, Edge } from './workspace.ts';
import { clamp, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH } from './workspace.ts';
import {
  clearDragSession,
  setDragPayload,
  type DragPayload,
  type DropIntent,
  type DropRouter,
} from '../drag/drag.ts';

// =====================================================================
// 拖动交互 — tab 拖拽（分屏/重排/跨组）与指针拖动（分屏把手/侧栏拖宽）。
// 只翻译手势并提交到 Workspace，不做常规渲染；DOM 结构由 views.ts 搭建。
// =====================================================================

const MIN_PANE_FRACTION = 0.1;

const draggableTabs = new WeakSet<HTMLElement>();

// ----- tab 拖拽（HTML5 Drag and Drop）-----

export function makeTabDraggable(tabEl: HTMLElement, leafId: string): void {
  if (draggableTabs.has(tabEl)) return;
  draggableTabs.add(tabEl);
  tabEl.draggable = true;
  tabEl.addEventListener('dragstart', (e) => {
    if (!e.dataTransfer) return;
    setDragPayload(e.dataTransfer, { kind: 'leaf', leafId }, tabEl);
    e.dataTransfer.effectAllowed = 'move';
  });
  tabEl.addEventListener('dragend', clearDragSession);
}

// 标签条落点：插入线指示 + 组内重排 / 跨组移动
export function attachStripDropTarget(
  router: DropRouter,
  ws: Workspace,
  strip: HTMLElement,
  node: TabsNode,
): void {
  const insertionLine = document.createElement('div');
  insertionLine.className = 'pane-tabs__insertion-line';
  strip.appendChild(insertionLine);
  router.register(strip, {
    accepts: isWorkspacePayload,
    resolve(event): DropIntent {
      return {
        kind: 'insert-tab',
        tabsId: node.id,
        index: tabInsertIndex(strip, event.clientX),
      };
    },
    preview(intent) {
      if (intent?.kind !== 'insert-tab') {
        insertionLine.style.display = 'none';
        return;
      }
      const tabEls = tabElements(strip);
      const stripRect = strip.getBoundingClientRect();
      const index = intent.index;
      let x: number;
      if (tabEls.length === 0) x = 0;
      else if (index >= tabEls.length)
        x = tabEls[tabEls.length - 1].getBoundingClientRect().right - stripRect.left;
      else x = tabEls[index].getBoundingClientRect().left - stripRect.left;
      insertionLine.style.display = 'block';
      insertionLine.style.left = `${x}px`;
    },
    drop(intent, payload) {
      if (intent.kind !== 'insert-tab') return;
      if (payload.kind === 'leaf')
        ws.moveLeaf(payload.leafId, node.id, intent.index);
      else if (payload.kind === 'view-type')
        ws.createLeaf(
          {
            type: payload.viewType,
            title: payload.title,
            state: payload.state,
          },
          { tabsId: node.id, index: intent.index },
        );
    },
  });
}

// 内容区落点：边缘 25% 分带 → 分屏；中央 → 并入该组末尾
export function attachContentDropTarget(
  router: DropRouter,
  ws: Workspace,
  content: HTMLElement,
  node: TabsNode,
): void {
  const overlay = document.createElement('div');
  overlay.className = 'pane-tabs__drop-overlay';
  content.appendChild(overlay);
  router.register(content, {
    accepts: isWorkspacePayload,
    resolve(event): DropIntent {
      const edge = contentDropEdge(content, event.clientX, event.clientY);
      return edge
        ? { kind: 'split-pane', tabsId: node.id, edge }
        : {
            kind: 'insert-tab',
            tabsId: node.id,
            index: node.children.length,
          };
    },
    preview(intent) {
      if (!intent) {
        overlay.style.display = 'none';
        return;
      }
      overlay.style.display = 'block';
      const edge = intent.kind === 'split-pane' ? intent.edge : null;
      switch (edge) {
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
    },
    drop(intent, payload) {
      if (payload.kind === 'leaf') {
        if (intent.kind === 'split-pane')
          ws.splitLeaf(payload.leafId, node.id, intent.edge);
        else if (intent.kind === 'insert-tab')
          ws.moveLeaf(payload.leafId, node.id, intent.index);
      } else if (payload.kind === 'view-type') {
        const options = {
          type: payload.viewType,
          title: payload.title,
          state: payload.state,
        };
        if (intent.kind === 'split-pane')
          ws.createLeaf(options, { tabsId: node.id, split: intent.edge });
        else if (intent.kind === 'insert-tab')
          ws.createLeaf(options, { tabsId: node.id, index: intent.index });
      }
    },
  });
}

function isWorkspacePayload(payload: DragPayload): boolean {
  return payload.kind === 'leaf' || payload.kind === 'view-type';
}

function tabElements(strip: HTMLElement): HTMLElement[] {
  return Array.from(
    strip.querySelectorAll<HTMLElement>('.pane-tabs__tab'),
  );
}

function tabInsertIndex(strip: HTMLElement, clientX: number): number {
  const tabs = tabElements(strip);
  for (let i = 0; i < tabs.length; i++) {
    const rect = tabs[i].getBoundingClientRect();
    if (clientX < rect.left + rect.width / 2) return i;
  }
  return tabs.length;
}

function contentDropEdge(
  content: HTMLElement,
  clientX: number,
  clientY: number,
): Edge | null {
  const rect = content.getBoundingClientRect();
  const relX = (clientX - rect.left) / rect.width;
  const relY = (clientY - rect.top) / rect.height;
  return relY < 0.25
    ? 'top'
    : relY > 0.75
      ? 'bottom'
      : relX < 0.25
        ? 'left'
        : relX > 0.75
          ? 'right'
          : null;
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
