import { Check, ChevronRight, createElement, type IconNode } from 'lucide'
import { Component } from './Component.ts'

export interface MenuPosition {
  x: number
  y: number
}

export class MenuItem {
  readonly dom: HTMLButtonElement
  private readonly menu: Menu
  private readonly iconEl: HTMLElement
  private readonly titleEl: HTMLElement
  private readonly shortcutEl: HTMLElement
  private clickHandler: (() => void | Promise<void>) | null = null
  private disabled = false

  constructor(menu: Menu) {
    this.menu = menu
    this.dom = document.createElement('button')
    this.dom.type = 'button'
    this.dom.className = 'menu-item'
    this.dom.setAttribute('role', 'menuitem')
    this.iconEl = document.createElement('span')
    this.iconEl.className = 'menu-item__icon'
    this.titleEl = document.createElement('span')
    this.titleEl.className = 'menu-item__title'
    this.shortcutEl = document.createElement('span')
    this.shortcutEl.className = 'menu-item__shortcut'
    this.dom.append(this.iconEl, this.titleEl, this.shortcutEl)
    this.dom.addEventListener('click', () => {
      if (this.disabled || !this.clickHandler) return
      const result = this.clickHandler()
      this.menu.hide()
      void result
    })
  }

  setTitle(title: string): this {
    this.titleEl.textContent = title
    return this
  }

  setIcon(icon: IconNode): this {
    this.iconEl.replaceChildren(createElement(icon))
    return this
  }

  setChecked(checked: boolean): this {
    this.dom.classList.toggle('menu-item--checked', checked)
    this.dom.setAttribute('aria-checked', String(checked))
    if (checked) this.setIcon(Check)
    return this
  }

  setDisabled(disabled: boolean): this {
    this.disabled = disabled
    ;(this.dom as HTMLButtonElement).disabled = disabled
    return this
  }

  setWarning(warning: boolean): this {
    this.dom.classList.toggle('menu-item--warning', warning)
    return this
  }

  setShortcut(shortcut: string): this {
    this.shortcutEl.textContent = shortcut
    return this
  }

  onClick(callback: () => void | Promise<void>): this {
    this.clickHandler = callback
    return this
  }

  setSubmenu(build: (submenu: Menu) => void): this {
    const arrow = createElement(ChevronRight)
    arrow.classList.add('menu-item__submenu-arrow')
    this.shortcutEl.replaceChildren(arrow)
    this.dom.setAttribute('aria-haspopup', 'menu')
    let submenu: Menu | null = null
    const open = () => {
      if (submenu?.isVisible()) return
      this.menu.closeSubmenus()
      submenu = new Menu(this.menu)
      build(submenu)
      const rect = this.dom.getBoundingClientRect()
      submenu.showAtPosition({ x: rect.right - 4, y: rect.top })
    }
    this.dom.addEventListener('pointerenter', open)
    this.dom.addEventListener('click', (event) => {
      event.stopPropagation()
      open()
    })
    return this
  }
}

/** Obsidian 风格的可扩展上下文菜单。 */
export class Menu extends Component {
  private static activeRoot: Menu | null = null
  readonly dom: HTMLElement
  private readonly parentMenu: Menu | null
  private readonly submenus = new Set<Menu>()
  private visible = false

  constructor(parentMenu: Menu | null = null) {
    super()
    this.parentMenu = parentMenu
    parentMenu?.submenus.add(this)
    this.dom = document.createElement('div')
    this.dom.className = 'menu'
    this.dom.setAttribute('role', 'menu')
    this.dom.tabIndex = -1
  }

  addItem(configure: (item: MenuItem) => void): this {
    const item = new MenuItem(this)
    configure(item)
    this.dom.appendChild(item.dom)
    return this
  }

  addSeparator(): this {
    const separator = document.createElement('div')
    separator.className = 'menu-separator'
    separator.setAttribute('role', 'separator')
    this.dom.appendChild(separator)
    return this
  }

  isVisible(): boolean {
    return this.visible
  }

  closeSubmenus(): void {
    for (const submenu of [...this.submenus]) submenu.hideSelf()
  }

  showAtMouseEvent(event: MouseEvent): void {
    event.preventDefault()
    this.showAtPosition({ x: event.clientX, y: event.clientY })
  }

  showAtPosition(position: MenuPosition): void {
    if (!this.parentMenu) {
      Menu.activeRoot?.hide()
      Menu.activeRoot = this
      document.addEventListener('pointerdown', this.handleOutsidePointerDown, true)
      document.addEventListener('keydown', this.handleKeydown)
    }
    this.visible = true
    document.body.appendChild(this.dom)
    const rect = this.dom.getBoundingClientRect()
    const x = Math.max(4, Math.min(position.x, window.innerWidth - rect.width - 4))
    const y = Math.max(4, Math.min(position.y, window.innerHeight - rect.height - 4))
    this.dom.style.left = `${x}px`
    this.dom.style.top = `${y}px`
    this.dom.querySelector<HTMLButtonElement>('.menu-item:not(:disabled)')?.focus()
  }

  hide(): void {
    if (this.parentMenu) {
      this.parentMenu.hide()
      return
    }
    if (!this.visible) return
    this.visible = false
    this.closeSubmenus()
    document.removeEventListener('pointerdown', this.handleOutsidePointerDown, true)
    document.removeEventListener('keydown', this.handleKeydown)
    this.dom.remove()
    if (Menu.activeRoot === this) Menu.activeRoot = null
    this.unload()
  }

  private hideSelf(): void {
    if (!this.visible) return
    this.visible = false
    this.closeSubmenus()
    this.submenus.clear()
    this.dom.remove()
    this.parentMenu?.submenus.delete(this)
  }

  private readonly handleOutsidePointerDown = (event: PointerEvent): void => {
    if (!this.containsTarget(event.target as Node)) this.hide()
  }

  private containsTarget(target: Node): boolean {
    if (this.dom.contains(target)) return true
    return [...this.submenus].some((submenu) => submenu.containsTarget(target))
  }

  private readonly handleKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      this.hide()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const items = [...this.dom.querySelectorAll<HTMLButtonElement>('.menu-item:not(:disabled)')]
    if (items.length === 0) return
    event.preventDefault()
    const current = items.indexOf(document.activeElement as HTMLButtonElement)
    const delta = event.key === 'ArrowDown' ? 1 : -1
    items[(current + delta + items.length) % items.length].focus()
  }
}
