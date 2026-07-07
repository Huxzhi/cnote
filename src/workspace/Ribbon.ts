export interface RibbonIconOptions {
  id: string;
  label: string;
  onClick: () => void;
}

export class Ribbon {
  readonly el: HTMLElement;
  private icons = new Map<string, HTMLButtonElement>();
  private hidden: Record<string, boolean>;
  private onVisibilityChange: (id: string, hidden: boolean) => void;

  constructor(
    initialHidden: Record<string, boolean>,
    onVisibilityChange: (id: string, hidden: boolean) => void,
  ) {
    this.hidden = { ...initialHidden };
    this.onVisibilityChange = onVisibilityChange;
    this.el = document.createElement('div');
    this.el.className = 'workspace-ribbon';
  }

  addIcon(options: RibbonIconOptions): HTMLButtonElement {
    if (this.icons.has(options.id)) {
      throw new Error(`Ribbon icon "${options.id}" already exists`);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'workspace-ribbon__icon';
    btn.title = options.label;
    btn.textContent = options.label.charAt(0).toUpperCase();
    btn.hidden = Boolean(this.hidden[options.id]);
    btn.addEventListener('click', options.onClick);
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const next = !this.hidden[options.id];
      this.hidden[options.id] = next;
      btn.hidden = next;
      this.onVisibilityChange(options.id, next);
    });
    this.el.appendChild(btn);
    this.icons.set(options.id, btn);
    return btn;
  }

  removeIcon(id: string): void {
    const btn = this.icons.get(id);
    if (!btn) return;
    btn.remove();
    this.icons.delete(id);
  }

  setHiddenItems(hidden: Record<string, boolean>): void {
    this.hidden = { ...hidden };
    for (const [id, btn] of this.icons) {
      btn.hidden = Boolean(this.hidden[id]);
    }
  }
}
