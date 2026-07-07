import type { PaneNode, SplitNode, TabsNode } from './paneModel.ts';
import {
  resizeSplit,
  findTabsNode,
  removeLeaf,
  insertLeafIntoTabs,
  activateTab,
  createLeaf,
} from './paneModel.ts';
import { clamp } from './state.ts';

const MIN_PANE_FRACTION = 0.1;

export interface PaneTreeOptions {
  root: PaneNode;
  onChange: (root: PaneNode) => void;
}

export class PaneTree {
  readonly el: HTMLElement;
  private root: PaneNode;
  private onChange: (root: PaneNode) => void;

  constructor(options: PaneTreeOptions) {
    this.root = options.root;
    this.onChange = options.onChange;
    this.el = document.createElement('div');
    this.el.className = 'pane-tree';
    this.render();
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
      tabEl.addEventListener('click', () => this.setActiveTab(node.id, leaf.id));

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

    container.append(strip, content);
    return container;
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
