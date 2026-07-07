export interface RibbonIconOptions {
  id: string;
  label: string;
  onClick: () => void;
}

export class Ribbon {
  readonly el: HTMLElement;
  private icons = new Map<string, HTMLButtonElement>();

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'workspace-ribbon';
  }

  addIcon(options: RibbonIconOptions): void {
    if (this.icons.has(options.id)) {
      throw new Error(`Ribbon icon "${options.id}" already exists`);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'workspace-ribbon__icon';
    btn.title = options.label;
    btn.textContent = options.label.charAt(0).toUpperCase();
    btn.addEventListener('click', options.onClick);
    this.el.appendChild(btn);
    this.icons.set(options.id, btn);
  }

  removeIcon(id: string): void {
    const btn = this.icons.get(id);
    if (!btn) return;
    btn.remove();
    this.icons.delete(id);
  }
}
