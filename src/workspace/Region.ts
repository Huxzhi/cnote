import type { PaneNode } from './paneModel.ts';
import { collectLeaves, findLeafOwner, activateTab } from './paneModel.ts';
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
  private railEl: HTMLElement | null;

  constructor(options: RegionOptions) {
    this.kind = options.kind;
    this.state = { ...options.initial };
    this.onChange = options.onChange;
    this.railEl = null;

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

    const header = this.buildHeader();
    this.railEl = this.buildRail();
    const resizer = this.buildResizer();
    this.el.append(header, this.railEl, this.bodyEl, resizer);
    this.applyCollapsedUI();
  }

  private buildHeader(): HTMLElement {
    const header = document.createElement('div');
    header.className = 'workspace-region__header';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'workspace-region__collapse-toggle';
    toggle.textContent = '«';
    toggle.title = '折叠/展开';
    toggle.addEventListener('click', () => this.setCollapsed(!this.state.collapsed));
    header.appendChild(toggle);
    return header;
  }

  private buildRail(): HTMLElement {
    const rail = document.createElement('div');
    rail.className = 'workspace-region__rail';
    return rail;
  }

  private renderRail(): void {
    if (!this.railEl) return;
    this.railEl.innerHTML = '';
    for (const leaf of collectLeaves(this.state.root)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'workspace-region__rail-icon';
      btn.textContent = leaf.state.state.title.charAt(0).toUpperCase();
      btn.title = leaf.state.state.title;
      btn.addEventListener('click', () => this.expandAndFocus(leaf.id));
      this.railEl.appendChild(btn);
    }
  }

  private expandAndFocus(leafId: string): void {
    const owner = findLeafOwner(this.state.root, leafId);
    if (owner) {
      this.state.root = activateTab(this.state.root, owner.id, leafId);
      this.paneTree.setRoot(this.state.root);
    }
    this.setCollapsed(false);
  }

  private setCollapsed(collapsed: boolean): void {
    this.state.collapsed = collapsed;
    this.applyCollapsedUI();
    this.onChange({ ...this.state });
  }

  private applyCollapsedUI(): void {
    this.el.classList.toggle('workspace-region--collapsed', this.state.collapsed);
    this.renderRail();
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
