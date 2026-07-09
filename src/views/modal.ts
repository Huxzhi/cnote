// 模态框：挂载为根元素的最后一个子节点的全屏覆盖层。点击空白背景或按
// Esc 关闭；因作为最后一个节点 + 高 z-index，不受其他内容遮挡。
export class Modal {
  private root: HTMLElement;
  readonly overlayEl: HTMLElement;
  readonly contentEl: HTMLElement;
  private closeCb?: () => void;
  private keyHandler: (e: KeyboardEvent) => void;

  constructor(root: HTMLElement) {
    this.root = root;
    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'modal-overlay';
    this.contentEl = document.createElement('div');
    this.contentEl.className = 'modal';
    this.overlayEl.appendChild(this.contentEl);
    this.overlayEl.addEventListener('click', (e) => {
      if (e.target === this.overlayEl) this.close(); // 点击空白背景关闭
    });
    this.keyHandler = (e) => {
      if (e.key === 'Escape') this.close();
    };
  }

  open(): void {
    this.root.appendChild(this.overlayEl); // 根元素的最后一个节点
    document.addEventListener('keydown', this.keyHandler);
  }

  close(): void {
    document.removeEventListener('keydown', this.keyHandler);
    this.overlayEl.remove();
    this.closeCb?.();
  }

  onClose(cb: () => void): void {
    this.closeCb = cb;
  }
}
