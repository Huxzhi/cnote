import { Component } from '../events.ts'
import type { LeafHandle } from './workspace.ts'

export interface ViewHooks {
  setState?(state: unknown): void
  getState?(): unknown
  onOpen?(): void
  onClose?(): void
}

/** 一个由 Workspace leaf 承载的页面实例。 */
export class View extends Component {
  readonly leaf: LeafHandle
  readonly el: HTMLElement
  private readonly hooks: ViewHooks

  constructor(leaf: LeafHandle, el: HTMLElement, hooks: ViewHooks = {}) {
    super()
    this.leaf = leaf
    this.el = el
    this.hooks = hooks
  }

  setState(state: unknown): void {
    this.hooks.setState?.(state)
  }

  getState(): unknown {
    return this.hooks.getState?.()
  }

  onOpen(): void {
    this.hooks.onOpen?.()
  }

  onClose(): void {
    this.hooks.onClose?.()
  }

  destroy(): void {
    try {
      this.onClose()
    } finally {
      this.unload()
    }
  }
}
