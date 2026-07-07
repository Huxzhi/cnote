export class StatusBar {
  readonly el: HTMLElement;
  private leftEl: HTMLElement;
  private rightEl: HTMLElement;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'workspace-statusbar';

    this.leftEl = document.createElement('div');
    this.leftEl.className = 'workspace-statusbar__left';

    this.rightEl = document.createElement('div');
    this.rightEl.className = 'workspace-statusbar__right';

    this.el.append(this.leftEl, this.rightEl);
  }

  setLeft(content: string): void {
    this.leftEl.textContent = content;
  }

  setRight(content: string): void {
    this.rightEl.textContent = content;
  }
}
