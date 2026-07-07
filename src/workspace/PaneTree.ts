import type { PaneNode, SplitNode, TabsNode, Edge, LeafNode } from './paneModel.ts';
import {
  resizeSplit,
  findTabsNode,
  findLeafOwner,
  removeLeaf,
  insertLeafIntoTabs,
  splitTabs,
  reorderTab,
  activateTab,
  createLeaf,
} from './paneModel.ts';
import { clamp } from './state.ts';

const MIN_PANE_FRACTION = 0.1;
const DRAG_MIME = 'application/x-cnote-leaf';

interface DragPayload {
  leafId: string;
  sourceTabsId: string;
}

export interface PaneTreeOptions {
  root: PaneNode;
  onChange: (root: PaneNode) => void;
}

export class PaneTree {
  // Each Region owns its own separate PaneTree instance with its own
  // independent tree, so a drag from one region's tab into another's pane
  // can't be resolved by searching `this.root` alone — the registry lets a
  // drop target reach into whichever live instance actually owns the leaf.
  private static instances = new Set<PaneTree>();

  readonly el: HTMLElement;
  private root: PaneNode;
  private onChange: (root: PaneNode) => void;

  constructor(options: PaneTreeOptions) {
    this.root = options.root;
    this.onChange = options.onChange;
    this.el = document.createElement('div');
    this.el.className = 'pane-tree';
    this.render();
    PaneTree.instances.add(this);
  }

  setRoot(root: PaneNode): void {
    this.root = root;
    this.render();
  }

  private render(): void {
    this.el.innerHTML = '';
    this.el.appendChild(this.renderNode(this.root));
  }

  private renderNode(node: PaneNode): HTMLElement {
    return node.type === 'split' ? this.renderSplit(node) : this.renderTabs(node);
  }

  private renderSplit(node: SplitNode): HTMLElement {
    const el = document.createElement('div');
    el.className = `pane-split pane-split--${node.direction}`;

    node.children.forEach((child, index) => {
      const childEl = this.renderNode(child);
      childEl.classList.add('pane-split__child');
      childEl.style.flexBasis = `${node.sizes[index] * 100}%`;
      el.appendChild(childEl);

      if (index < node.children.length - 1) {
        const handle = document.createElement('div');
        handle.className = `pane-split__handle pane-split__handle--${node.direction}`;
        handle.addEventListener('pointerdown', (e) => this.handleResizeStart(e, node, index, handle));
        el.appendChild(handle);
      }
    });

    return el;
  }

  private renderTabs(node: TabsNode): HTMLElement {
    const container = document.createElement('div');
    container.className = 'pane-tabs';

    const strip = document.createElement('div');
    strip.className = 'pane-tabs__strip';

    for (const leaf of node.children) {
      const tabEl = document.createElement('div');
      tabEl.className = 'pane-tabs__tab';
      tabEl.classList.toggle('pane-tabs__tab--active', leaf.id === node.activeId);
      tabEl.draggable = true;
      tabEl.addEventListener('click', () => this.setActiveTab(node.id, leaf.id));
      tabEl.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData(DRAG_MIME, JSON.stringify({ leafId: leaf.id, sourceTabsId: node.id }));
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      });

      const titleEl = document.createElement('span');
      titleEl.textContent = leaf.state.state.title;

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'pane-tabs__tab-close';
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeTab(leaf.id);
      });

      tabEl.append(titleEl, closeBtn);
      strip.appendChild(tabEl);
    }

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
      this.showInsertionLine(insertionLine, strip, tabEls, index);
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
        this.handleDropOnStrip(node.id, payload, currentInsertIndex);
      }
      currentInsertIndex = null;
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'pane-tabs__add';
    addBtn.textContent = '+';
    addBtn.title = '新建占位标签页';
    addBtn.addEventListener('click', () => this.addTab(node.id));
    strip.appendChild(addBtn);

    const content = document.createElement('div');
    content.className = 'pane-tabs__content';
    const activeLeaf = node.children.find((leaf) => leaf.id === node.activeId);
    content.textContent = activeLeaf
      ? `占位内容区 - "${activeLeaf.state.state.title}" 尚未接入编辑器`
      : '没有打开的标签页';

    const overlay = document.createElement('div');
    overlay.className = 'pane-tabs__drop-overlay';
    content.appendChild(overlay);

    let currentEdge: Edge | null = null;

    content.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types.includes(DRAG_MIME)) return;
      e.preventDefault();
      const rect = content.getBoundingClientRect();
      currentEdge = this.computeEdgeZone(e.clientX, e.clientY, rect);
      this.showDropOverlay(overlay, currentEdge);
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
        this.handleDropOnContent(node.id, payload, currentEdge);
      }
      currentEdge = null;
    });

    container.append(strip, content);
    return container;
  }

  private computeEdgeZone(x: number, y: number, rect: DOMRect): Edge | null {
    const relX = (x - rect.left) / rect.width;
    const relY = (y - rect.top) / rect.height;
    if (relY < 0.25) return 'top';
    if (relY > 0.75) return 'bottom';
    if (relX < 0.25) return 'left';
    if (relX > 0.75) return 'right';
    return null;
  }

  private showDropOverlay(overlay: HTMLElement, edge: Edge | null): void {
    overlay.style.display = 'block';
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
  }

  // Removes `leafId` from wherever it currently lives — this tree, or (for a
  // cross-region drag) another live PaneTree instance — and returns it.
  // Returns null if it can't be found, or if removing it would empty the
  // owning tree entirely (RegionState.root can't represent an empty tree).
  private extractLeaf(leafId: string): LeafNode | null {
    const localOwner = findLeafOwner(this.root, leafId);
    if (localOwner) {
      const leaf = localOwner.children.find((l) => l.id === leafId);
      if (!leaf) return null;
      const result = removeLeaf(this.root, leafId);
      if (!result) return null;
      this.root = result;
      return leaf;
    }
    for (const instance of PaneTree.instances) {
      if (instance === this) continue;
      const owner = findLeafOwner(instance.root, leafId);
      if (!owner) continue;
      const leaf = owner.children.find((l) => l.id === leafId);
      if (!leaf) return null;
      const result = removeLeaf(instance.root, leafId);
      if (!result) return null;
      instance.root = result;
      instance.render();
      instance.onChange(instance.root);
      return leaf;
    }
    return null;
  }

  private handleDropOnContent(targetTabsId: string, payload: DragPayload, edge: Edge | null): void {
    if (payload.sourceTabsId === targetTabsId && edge === null) return;
    const leaf = this.extractLeaf(payload.leafId);
    if (!leaf) return;
    const targetNode = findTabsNode(this.root, targetTabsId);
    if (!targetNode) return; // target group no longer exists once the dragged leaf's own group was pruned

    this.root =
      edge === null
        ? insertLeafIntoTabs(this.root, targetTabsId, leaf, targetNode.children.length)
        : splitTabs(this.root, targetTabsId, edge, leaf);
    this.render();
    this.onChange(this.root);
  }

  private showInsertionLine(
    line: HTMLElement,
    strip: HTMLElement,
    tabEls: HTMLElement[],
    index: number,
  ): void {
    line.style.display = 'block';
    const stripRect = strip.getBoundingClientRect();
    let x: number;
    if (tabEls.length === 0) {
      x = 0;
    } else if (index >= tabEls.length) {
      x = tabEls[tabEls.length - 1].getBoundingClientRect().right - stripRect.left;
    } else {
      x = tabEls[index].getBoundingClientRect().left - stripRect.left;
    }
    line.style.left = `${x}px`;
  }

  // Reordering within the same tabs node is always local (a tabs node
  // belongs to exactly one tree), but a cross-group move can land on a
  // different region's tree entirely, so it goes through the same
  // extractLeaf() used by handleDropOnContent for cross-instance moves.
  private handleDropOnStrip(targetTabsId: string, payload: DragPayload, insertIndex: number): void {
    if (payload.sourceTabsId === targetTabsId) {
      this.root = reorderTab(this.root, targetTabsId, payload.leafId, insertIndex);
      this.render();
      this.onChange(this.root);
      return;
    }

    const leaf = this.extractLeaf(payload.leafId);
    if (!leaf) return;
    const targetNode = findTabsNode(this.root, targetTabsId);
    if (!targetNode) return;
    const clampedIndex = Math.min(insertIndex, targetNode.children.length);
    this.root = insertLeafIntoTabs(this.root, targetTabsId, leaf, clampedIndex);
    this.render();
    this.onChange(this.root);
  }

  private setActiveTab(tabsId: string, leafId: string): void {
    this.root = activateTab(this.root, tabsId, leafId);
    this.render();
    this.onChange(this.root);
  }

  private addTab(tabsId: string): void {
    const tabsNode = findTabsNode(this.root, tabsId);
    if (!tabsNode) return;
    const leaf = createLeaf(`Untitled ${tabsNode.children.length + 1}`);
    this.root = insertLeafIntoTabs(this.root, tabsId, leaf, tabsNode.children.length);
    this.render();
    this.onChange(this.root);
  }

  private closeTab(leafId: string): void {
    const result = removeLeaf(this.root, leafId);
    // Closing the last leaf in the whole region has no defined empty state
    // yet, so it's a deliberate no-op rather than modeling a null tree.
    if (!result) return;
    this.root = result;
    this.render();
    this.onChange(this.root);
  }

  // `render()` tears down and rebuilds the DOM (including a brand new handle
  // element) on every frame of the drag. Pointer capture is implicitly
  // released once its target element is detached, so the drag listeners are
  // bound to `document` instead of `handle` — document never gets torn down,
  // so it keeps receiving move/up events for the rest of the drag regardless
  // of how many times the handle underneath gets replaced.
  private handleResizeStart(
    event: PointerEvent,
    split: SplitNode,
    index: number,
    handle: HTMLElement,
  ): void {
    event.preventDefault();
    const container = handle.parentElement;
    if (!container) return;
    const containerRect = container.getBoundingClientRect();
    const containerSize = split.direction === 'horizontal' ? containerRect.width : containerRect.height;
    const startPos = split.direction === 'horizontal' ? event.clientX : event.clientY;
    const startSizes = [...split.sizes];
    const a = index;
    const b = index + 1;

    handle.classList.add('pane-split__handle--active');

    const handleMove = (moveEvent: PointerEvent) => {
      const pos = split.direction === 'horizontal' ? moveEvent.clientX : moveEvent.clientY;
      const deltaFraction = (pos - startPos) / containerSize;
      const pairTotal = startSizes[a] + startSizes[b];
      const newA = clamp(startSizes[a] + deltaFraction, MIN_PANE_FRACTION, pairTotal - MIN_PANE_FRACTION);
      const sizes = [...startSizes];
      sizes[a] = newA;
      sizes[b] = pairTotal - newA;
      this.root = resizeSplit(this.root, split.id, sizes);
      this.render();
    };

    const handleUp = () => {
      document.removeEventListener('pointermove', handleMove);
      document.removeEventListener('pointerup', handleUp);
      this.onChange(this.root);
    };

    document.addEventListener('pointermove', handleMove);
    document.addEventListener('pointerup', handleUp);
  }
}
