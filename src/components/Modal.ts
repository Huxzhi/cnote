import { Component } from './Component.ts'

// 模态框：挂载为根元素最后一个子节点的全屏覆盖层。
// 点击空白背景或按 Esc 关闭；注册的资源会在关闭时统一清理。
export class Modal extends Component {
  private readonly root: HTMLElement
  readonly overlayEl: HTMLElement
  readonly contentEl: HTMLElement
  private opened = false

  constructor(root: HTMLElement) {
    super()
    this.root = root
    this.overlayEl = document.createElement('div')
    this.overlayEl.className = 'modal-overlay'
    this.contentEl = document.createElement('div')
    this.contentEl.className = 'modal'
    this.overlayEl.appendChild(this.contentEl)
    this.overlayEl.addEventListener('click', this.handleOverlayClick)
  }

  open(): void {
    if (this.opened) return
    this.opened = true
    this.root.appendChild(this.overlayEl)
    document.addEventListener('keydown', this.handleKeydown)
    this.onOpen()
  }

  close(): void {
    if (!this.opened) return
    this.opened = false
    document.removeEventListener('keydown', this.handleKeydown)
    this.overlayEl.remove()
    try {
      this.onClose()
    } finally {
      this.unload()
    }
  }

  onOpen(): void {}

  onClose(): void {}

  private readonly handleOverlayClick = (event: MouseEvent): void => {
    if (event.target === this.overlayEl) this.close()
  }

  private readonly handleKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') this.close()
  }
}
