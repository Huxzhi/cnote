import { redoDepth, undoDepth } from '@codemirror/commands'
import { syntaxTree } from '@codemirror/language'
import type { EditorView, ViewUpdate } from '@codemirror/view'
import {
  Bold, Brackets, ChevronDown, Code, CodeXml, EllipsisVertical, Heading1, Heading2, Heading3,
  Highlighter, Image, IndentDecrease, IndentIncrease, Italic, Link, List, ListChecks, ListOrdered,
  MessageSquareText, Minus, Quote, Redo2, RemoveFormatting, Sigma, Strikethrough, Table, Undo2,
  createElement, type IconNode,
} from 'lucide'
import { Menu } from '../../components/Menu.ts'
import { COLOR_CHOICES } from '../../lib/cm6/colorPrefix.ts'
import type { WorkspaceLeaf } from '../../workspace/runtime.ts'
import { activeFormats, runToolbarAction, type ToolbarAction } from './editingToolbarCommands.ts'
import { groupNames, groups, type EditingToolbarData, type ToolbarGroup } from './editingToolbarData.ts'

type Control = ToolbarAction | 'colors' | 'headings' | 'more'
type Tool = [id: Control, label: string, icon: IconNode, toggle?: boolean]
const tools: Record<ToolbarGroup, Tool[]> = {
  history: [['undo', '撤销', Undo2], ['redo', '重做', Redo2]],
  inline: [
    ['bold', '加粗', Bold, true], ['italic', '斜体', Italic, true],
    ['strikethrough', '删除线', Strikethrough, true], ['highlight', '高亮', Highlighter, true],
    ['colors', '高亮颜色', ChevronDown], ['inline-code', '行内代码', Code, true],
    ['clear-formatting', '清除格式', RemoveFormatting],
  ],
  blocks: [
    ['heading-1', '一级标题', Heading1, true], ['heading-2', '二级标题', Heading2, true],
    ['heading-3', '三级标题', Heading3, true], ['headings', '段落与标题', ChevronDown],
    ['quote', '引用', Quote, true], ['callout', 'Callout 提示块', MessageSquareText],
  ],
  lists: [
    ['bullet-list', '无序列表', List, true], ['ordered-list', '有序列表', ListOrdered, true],
    ['task-list', '任务列表', ListChecks, true], ['outdent', '减少缩进', IndentDecrease],
    ['indent', '增加缩进', IndentIncrease],
  ],
  insert: [
    ['wikilink', '双链', Brackets], ['link', '外部链接', Link], ['embed', '嵌入或图片', Image],
    ['code-block', '代码块', CodeXml], ['math', '数学公式', Sigma], ['table', '表格', Table],
    ['divider', '分隔线', Minus],
  ],
}

interface Entry {
  tool: Tool
  button: HTMLButtonElement
  group: HTMLElement
  separator?: HTMLElement
}

export class EditingToolbarView {
  readonly view: EditorView
  readonly leaf: WorkspaceLeaf
  private readonly dispose: () => void
  private readonly toolbarEl = document.createElement('div')
  private readonly fallback = !('focusGroup' in HTMLElement.prototype)
  private readonly resize = new ResizeObserver(() => this.layout())
  private readonly entries: Entry[] = []
  private readonly more = this.button(['more', '更多操作', EllipsisVertical])
  private readonly scroll: HTMLElement | null
  private listeners = new AbortController()
  private data!: EditingToolbarData
  private menu?: Menu
  private frame = 0
  private dismissed = false

  constructor(view: EditorView, leaf: WorkspaceLeaf, dispose: () => void) {
    this.view = view
    this.leaf = leaf
    this.dispose = dispose
    const host = leaf?.view?.containerEl ?? view.dom.closest('.markdown-view')
    this.scroll = host?.querySelector(':scope > .markdown-view__scroll') ?? null
    const bar = this.toolbarEl
    bar.className = 'editing-toolbar'
    bar.setAttribute('role', 'toolbar')
    bar.setAttribute('focusgroup', 'toolbar wrap')
    bar.setAttribute('aria-label', 'Markdown 编辑工具栏')
    bar.addEventListener('mousedown', event => event.preventDefault())
    bar.addEventListener('keydown', event => this.navigate(event))
    bar.addEventListener('focusin', event => this.rove(event.target as HTMLButtonElement))
    bar.addEventListener('focusout', () => this.schedulePosition())
  }

  private button([id, label, icon, toggle]: Tool): HTMLButtonElement {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'editing-toolbar__button'
    button.dataset.command = id
    button.setAttribute('aria-label', label)
    button.title = label + (id === 'undo' ? ' (Ctrl/Cmd+Z)' : id === 'redo' ? ' (Ctrl/Cmd+Shift+Z)' : '')
    if (toggle) button.setAttribute('aria-pressed', 'false')
    if (id === 'more' || id === 'colors' || id === 'headings') {
      button.setAttribute('aria-haspopup', 'menu')
      button.setAttribute('aria-expanded', 'false')
    }
    const svg = createElement(icon)
    svg.setAttribute('aria-hidden', 'true')
    button.append(svg)
    button.addEventListener('click', () => {
      if (button.ariaDisabled !== 'true') this.activate(id, button)
    })
    return button
  }

  configure(data: EditingToolbarData): void {
    this.detach()
    this.data = data
    if (!data.visible || this.view.state.readOnly || data.hiddenGroups.length === groups.length) return
    const bar = this.toolbarEl
    const following = data.position === 'following'
    bar.classList.toggle('editing-toolbar--following', following)
    bar.classList.toggle('editing-toolbar--wrap', !following && data.overflowMode === 'wrap')
    bar.removeAttribute('style')
    bar.hidden = following
    this.dismissed = false
    for (const id of groups) {
      if (data.hiddenGroups.includes(id)) continue
      let separator
      if (this.entries.length) {
        separator = document.createElement('span')
        separator.setAttribute('role', 'separator')
        separator.setAttribute('aria-orientation', 'vertical')
        bar.append(separator)
      }
      const group = document.createElement('div')
      group.className = 'editing-toolbar__group'
      group.setAttribute('role', 'group')
      group.setAttribute('aria-label', groupNames[id])
      for (const tool of tools[id]) {
        const button = this.button(tool)
        group.append(button)
        this.entries.push({ tool, button, group, separator })
      }
      bar.append(group)
    }
    this.more.hidden = true
    bar.append(this.more)
    if (this.scroll) this.scroll.before(bar)
    else this.view.scrollDOM.before(bar)
    this.refresh()
    this.rove()
    this.resize.observe(bar)
    if (following) {
      this.listeners = new AbortController()
      const { signal } = this.listeners
      this.resize.observe(this.view.dom)
      window.addEventListener('scroll', () => this.schedulePosition(), { capture: true, signal })
      window.addEventListener('resize', () => this.schedulePosition(), { signal })
      this.view.contentDOM.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !bar.hidden) this.dismiss()
      }, { signal })
      this.schedulePosition()
    }
  }

  update(update: ViewUpdate): void {
    if (update.startState.readOnly !== update.state.readOnly) return this.configure(this.data)
    if (!this.entries.length) return
    if (update.docChanged || update.selectionSet || syntaxTree(update.startState) !== syntaxTree(update.state)) {
      this.refresh()
      if (update.selectionSet) this.dismissed = false
    }
    this.schedulePosition()
  }

  private refresh(): void {
    const state = this.view.state
    const active = activeFormats(state)
    for (const { tool: [id, , , toggle], button } of this.entries) {
      if (toggle) button.setAttribute('aria-pressed', String(active.has(id as ToolbarAction)))
      if (id === 'undo' || id === 'redo') {
        button.setAttribute('aria-disabled', String((id === 'undo' ? undoDepth(state) : redoDepth(state)) === 0))
      }
    }
  }

  private layout(): void {
    const bar = this.toolbarEl
    if (bar.hidden || !bar.clientWidth || !this.entries.length) return
    if (this.data.position === 'top' && this.data.overflowMode === 'wrap') return
    // Restore once and measure the natural row, including the actual CSS gaps
    // and touch target sizes. Hide the tail in a separate write pass.
    for (const { button, group, separator } of this.entries) {
      button.hidden = group.hidden = false
      if (separator) separator.hidden = false
    }
    this.more.hidden = false
    const right = bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight) - bar.clientLeft
    const ends = this.entries.map(({ button }) => button.getBoundingClientRect().right)
    const overflow = ends[ends.length - 1] > right
    const limit = right - (overflow ? this.more.offsetWidth : 0)
    this.more.hidden = !overflow
    this.entries.forEach(({ button, group, separator }, index) => {
      button.hidden = ends[index] > limit
      if (button === group.firstChild) {
        group.hidden = button.hidden
        if (separator) separator.hidden = group.hidden
      }
    })
    this.rove()
  }

  private schedulePosition(): void {
    if (this.data.position !== 'following' || this.frame || !this.entries.length) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      const bar = this.toolbarEl
      const selection = this.view.state.selection.main
      if (this.dismissed || selection.empty || !(this.view.hasFocus || this.menu || bar.contains(document.activeElement))) {
        bar.hidden = true
        return
      }
      const anchor = this.view.coordsAtPos(selection.head)
      const bounds = this.view.dom.getBoundingClientRect()
      const viewport = (this.scroll ?? this.view.dom).getBoundingClientRect()
      const left = Math.max(0, bounds.left) + 4
      const right = Math.min(innerWidth, bounds.right) - 4
      const top = Math.max(0, viewport.top) + 4
      const bottom = Math.min(innerHeight, viewport.bottom) - 4
      if (!anchor || anchor.bottom < top || anchor.top > bottom || right <= left) {
        bar.hidden = true
        return
      }
      bar.style.maxWidth = Math.min(390, right - left) + 'px'
      bar.hidden = false
      this.layout()
      const width = bar.offsetWidth, height = bar.offsetHeight
      const above = anchor.top - height - 8
      bar.style.left = Math.max(left, Math.min(right - width, anchor.left - width / 2)) + 'px'
      bar.style.top = Math.max(top, Math.min(bottom - height, above >= top ? above : anchor.bottom + 8)) + 'px'
    })
  }

  private populateMenu(menu: Menu, id: 'colors' | 'bold' | 'headings' | 'more'): void {
    menu.dom.classList.add('editing-toolbar-menu')
    menu.dom.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        this.dismiss()
        this.view.focus()
      }
    })
    if (id === 'colors' || id === 'bold') {
      const action = id === 'colors' ? 'highlight' : 'bold'
      const label = id === 'colors' ? '高亮' : '加粗'
      menu.addItem(item => item.setTitle('默认' + label).onClick(() => runToolbarAction(this.view, action, '')))
      for (const { name, emoji } of COLOR_CHOICES) {
        menu.addItem(item => item.setTitle(emoji + ' ' + name).onClick(() => runToolbarAction(this.view, action, emoji)))
      }
      menu.addSeparator()
      menu.addItem(item => item.setTitle('清除' + label).onClick(() => runToolbarAction(this.view, action, 'clear')))
      if (id === 'colors') {
        menu.addItem(item => item.setTitle('彩色加粗').setIcon(Bold)
          .setSubmenu(submenu => this.populateMenu(submenu, 'bold')))
      }
    } else if (id === 'headings') {
      const active = activeFormats(this.view.state)
      for (let level = 0; level <= 6; level++) {
        const action = (level ? 'heading-' + level : 'paragraph') as ToolbarAction
        menu.addItem(item => item.setTitle(level ? 'H' + level : '正文')
          .setChecked(active.has(action)).onClick(() => runToolbarAction(this.view, action)))
      }
    } else {
      let previous
      for (const { button, group, tool: [action, label, icon, toggle] } of this.entries) {
        if (!button.hidden) continue
        if (previous && previous !== group) menu.addSeparator()
        previous = group
        menu.addItem(item => {
          item.setTitle(label).setIcon(icon).setDisabled(button.ariaDisabled === 'true')
          if (toggle) item.setChecked(button.ariaPressed === 'true')
          if (action === 'colors' || action === 'headings') {
            item.setSubmenu(submenu => this.populateMenu(submenu, action))
          } else if (action !== 'more') {
            item.onClick(() => runToolbarAction(this.view, action))
          }
        })
      }
    }
  }

  private activate(id: Control, anchor: HTMLButtonElement): void {
    if (id !== 'more' && id !== 'colors' && id !== 'headings') return runToolbarAction(this.view, id)
    const expanded = anchor.getAttribute('aria-expanded') === 'true'
    this.menu?.hide()
    if (expanded) return this.view.focus()
    const menu = this.menu = new Menu()
    this.populateMenu(menu, id)
    anchor.setAttribute('aria-expanded', 'true')
    // Let click toggle the owner before Menu's document listener can dismiss it
    // as an outside pointer press. Other targets still close the menu normally.
    const keepOwner = (event: PointerEvent) => {
      if (anchor.contains(event.target as Node)) event.stopPropagation()
    }
    window.addEventListener('pointerdown', keepOwner, true)
    menu.register(() => {
      window.removeEventListener('pointerdown', keepOwner, true)
      anchor.setAttribute('aria-expanded', 'false')
      this.menu = undefined
      this.schedulePosition()
    })
    const rect = anchor.getBoundingClientRect()
    menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 })
  }

  private visible(): HTMLButtonElement[] {
    return [...this.entries.map(entry => entry.button), this.more].filter(button => !button.hidden)
  }

  private rove(target?: HTMLButtonElement): void {
    if (!this.fallback) return
    const buttons = this.visible()
    const current = target ?? buttons.find(button => button.tabIndex === 0) ?? buttons[0]
    for (const button of buttons) button.tabIndex = button === current ? 0 : -1
  }

  private dismiss(): void {
    if (this.data.position === 'following') {
      this.dismissed = true
      this.toolbarEl.hidden = true
    }
  }

  private navigate(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault()
      this.dismiss()
      this.view.focus()
      return
    }
    if (!this.fallback) return
    const buttons = this.visible()
    const index = buttons.indexOf(event.target as HTMLButtonElement)
    let next
    switch (event.key) {
      case 'Home': next = 0; break
      case 'End': next = buttons.length - 1; break
      case 'ArrowLeft': next = (index + buttons.length - 1) % buttons.length; break
      case 'ArrowRight': next = (index + 1) % buttons.length; break
      default: return
    }
    event.preventDefault()
    buttons[next].focus()
  }

  private detach(): void {
    this.menu?.hide()
    this.listeners.abort()
    this.resize.disconnect()
    cancelAnimationFrame(this.frame)
    this.frame = 0
    this.entries.length = 0
    this.toolbarEl.remove()
    this.toolbarEl.replaceChildren()
  }

  destroy(): void {
    this.detach()
    this.dispose()
  }
}
