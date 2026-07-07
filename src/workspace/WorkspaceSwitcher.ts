export interface WorkspaceSwitcherOptions {
  getNames: () => string[];
  getActive: () => string;
  onSwitch: (name: string) => void;
  onCreate: (name: string) => void;
  onDelete: (name: string) => void;
}

export class WorkspaceSwitcher {
  readonly el: HTMLElement;
  private options: WorkspaceSwitcherOptions;
  private listEl: HTMLElement;
  private inputEl: HTMLInputElement;
  private errorEl: HTMLElement;
  private isOpen: boolean;

  constructor(options: WorkspaceSwitcherOptions) {
    this.options = options;
    this.isOpen = false;

    this.el = document.createElement('div');
    this.el.className = 'workspace-switcher';
    this.el.style.display = 'none';

    this.listEl = document.createElement('div');
    this.listEl.className = 'workspace-switcher__list';

    const form = document.createElement('div');
    form.className = 'workspace-switcher__form';

    this.inputEl = document.createElement('input');
    this.inputEl.type = 'text';
    this.inputEl.placeholder = '新工作区名称';
    this.inputEl.className = 'workspace-switcher__input';

    const createBtn = document.createElement('button');
    createBtn.type = 'button';
    createBtn.textContent = '新建';
    createBtn.className = 'workspace-switcher__create';
    createBtn.addEventListener('click', () => this.handleCreate());

    form.append(this.inputEl, createBtn);

    this.errorEl = document.createElement('div');
    this.errorEl.className = 'workspace-switcher__error';

    this.el.append(this.listEl, form, this.errorEl);

    document.addEventListener('click', (e) => {
      if (!this.isOpen) return;
      const target = e.target as Node;
      if (!this.el.contains(target) && !(e.target as HTMLElement).closest('[data-workspace-switcher-toggle]')) {
        this.close();
      }
    });
  }

  toggle(): void {
    if (this.isOpen) {
      this.close();
    } else {
      this.openPanel();
    }
  }

  private openPanel(): void {
    this.isOpen = true;
    this.el.style.display = 'block';
    this.errorEl.textContent = '';
    this.renderList();
  }

  private close(): void {
    this.isOpen = false;
    this.el.style.display = 'none';
  }

  private renderList(): void {
    this.listEl.innerHTML = '';
    const names = this.options.getNames();
    const active = this.options.getActive();

    for (const name of names) {
      const row = document.createElement('div');
      row.className = 'workspace-switcher__row';
      row.classList.toggle('workspace-switcher__row--active', name === active);

      const label = document.createElement('span');
      label.textContent = name;
      label.className = 'workspace-switcher__row-label';
      label.addEventListener('click', () => {
        this.options.onSwitch(name);
        this.close();
      });

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.textContent = '×';
      deleteBtn.className = 'workspace-switcher__row-delete';
      deleteBtn.disabled = names.length <= 1;
      deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.options.onDelete(name);
        this.renderList();
      });

      row.append(label, deleteBtn);
      this.listEl.appendChild(row);
    }
  }

  private handleCreate(): void {
    const name = this.inputEl.value.trim();
    if (!name) {
      this.errorEl.textContent = '名称不能为空';
      return;
    }
    if (this.options.getNames().includes(name)) {
      this.errorEl.textContent = '该名称已存在';
      return;
    }
    this.options.onCreate(name);
    this.inputEl.value = '';
    this.errorEl.textContent = '';
    this.close();
  }
}
