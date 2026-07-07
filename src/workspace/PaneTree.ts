import type { PaneNode, SplitNode } from './paneModel.ts';
import { resizeSplit } from './paneModel.ts';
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

  private render(): void {
    this.el.innerHTML = '';
    this.el.appendChild(this.renderNode(this.root));
  }

  private renderNode(node: PaneNode): HTMLElement {
    if (node.type === 'split') return this.renderSplit(node);
    const stub = document.createElement('div');
    stub.className = 'pane-split__child pane-tabs-stub';
    stub.textContent = `tabs:${node.id}`;
    return stub;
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
