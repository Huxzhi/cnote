import type { PaneNode } from './paneModel.ts';
import type { RegionState } from './state.ts';
import { SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH, clamp } from './state.ts';
import { PaneTree } from './PaneTree.ts';

export type RegionKind = 'left' | 'right' | 'main';

export interface RegionOptions {
  kind: RegionKind;
  initial: RegionState;
  onChange: (state: RegionState) => void;
}

export class Region {
  readonly el: HTMLElement;
  private kind: RegionKind;
  private state: RegionState;
  private onChange: (state: RegionState) => void;
  private paneTree: PaneTree;
  private bodyEl: HTMLElement;

  constructor(options: RegionOptions) {
    this.kind = options.kind;
    this.state = { ...options.initial };
    this.onChange = options.onChange;

    this.el = document.createElement('div');
    this.el.className = `workspace-region workspace-region--${this.kind}`;
    if (this.kind !== 'main') {
      this.el.style.setProperty('--region-width', `${this.state.width}px`);
    }

    this.bodyEl = document.createElement('div');
    this.bodyEl.className = 'workspace-region__body';

    this.paneTree = new PaneTree({
      root: this.state.root,
      onChange: (root: PaneNode) => {
        this.state.root = root;
        this.onChange({ ...this.state });
      },
    });
    this.bodyEl.appendChild(this.paneTree.el);

    if (this.kind === 'main') {
      this.el.appendChild(this.bodyEl);
      return;
    }

    const resizer = this.buildResizer();
    this.el.append(this.bodyEl, resizer);
    this.applyCollapsedUI();
  }

  // Collapsing a sidebar now hides it entirely (width:0) instead of showing
  // a narrow icon rail — the toggle affordance lives outside the region
  // itself (Ribbon for left, a handle on main's right edge for right), so
  // Region only needs to expose a way to flip its own collapsed state.
  toggleCollapsed(): void {
    this.state.collapsed = !this.state.collapsed;
    this.applyCollapsedUI();
    this.onChange({ ...this.state });
  }

  private applyCollapsedUI(): void {
    this.el.classList.toggle('workspace-region--collapsed', this.state.collapsed);
  }

  private buildResizer(): HTMLElement {
    const resizer = document.createElement('div');
    resizer.className = 'workspace-region__resizer';
    resizer.addEventListener('pointerdown', (e) => this.handleResizeStart(e, resizer));
    return resizer;
  }

  private handleResizeStart(event: PointerEvent, resizer: HTMLElement): void {
    event.preventDefault();
    resizer.setPointerCapture(event.pointerId);
    resizer.classList.add('workspace-region__resizer--active');
    const startX = event.clientX;
    const startWidth = this.state.width;
    let finalWidth = startWidth;

    const handleMove = (moveEvent: PointerEvent) => {
      const delta = this.kind === 'left' ? moveEvent.clientX - startX : startX - moveEvent.clientX;
      finalWidth = clamp(startWidth + delta, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH);
      this.el.style.setProperty('--region-width', `${finalWidth}px`);
    };

    const handleUp = () => {
      resizer.classList.remove('workspace-region__resizer--active');
      resizer.releasePointerCapture(event.pointerId);
      resizer.removeEventListener('pointermove', handleMove);
      resizer.removeEventListener('pointerup', handleUp);
      this.state.width = finalWidth;
      this.onChange({ ...this.state });
    };

    resizer.addEventListener('pointermove', handleMove);
    resizer.addEventListener('pointerup', handleUp);
  }
}
