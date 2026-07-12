export type NoticeMessage = string | DocumentFragment

/** Obsidian 风格的轻量通知：创建即显示，支持自动或手动关闭。 */
export class Notice {
  private static containerEl: HTMLElement | null = null

  readonly noticeEl: HTMLElement
  private timeoutId: number | null = null
  private hidden = false

  constructor(message: NoticeMessage, duration = 5000) {
    this.noticeEl = document.createElement('div')
    this.noticeEl.className = 'notice'
    this.noticeEl.setAttribute('role', 'status')
    this.noticeEl.setAttribute('aria-live', 'polite')
    this.noticeEl.addEventListener('click', () => this.hide())
    this.setMessage(message)
    Notice.getContainer().appendChild(this.noticeEl)
    this.setDuration(duration)
  }

  setMessage(message: NoticeMessage): this {
    if (typeof message === 'string') this.noticeEl.textContent = message
    else this.noticeEl.replaceChildren(message)
    return this
  }

  isShown(): boolean {
    return !this.hidden
  }

  /** duration=0 表示持续显示，直到调用 hide()。 */
  setDuration(duration: number): this {
    if (this.timeoutId !== null) window.clearTimeout(this.timeoutId)
    this.timeoutId = null
    if (duration > 0) {
      this.timeoutId = window.setTimeout(() => this.hide(), duration)
    }
    return this
  }

  hide(): void {
    if (this.hidden) return
    this.hidden = true
    if (this.timeoutId !== null) window.clearTimeout(this.timeoutId)
    this.timeoutId = null
    this.noticeEl.remove()
    const container = Notice.containerEl
    if (container && container.childElementCount === 0) {
      container.remove()
      Notice.containerEl = null
    }
  }

  private static getContainer(): HTMLElement {
    if (this.containerEl?.isConnected) return this.containerEl
    const container = document.createElement('div')
    container.className = 'notice-container'
    container.setAttribute('aria-label', '通知')
    document.body.appendChild(container)
    this.containerEl = container
    return container
  }
}
