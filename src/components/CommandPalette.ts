import {
  formatHotkey,
  type Command,
  type CommandManager,
} from '../commands.ts'
import { Modal } from './Modal.ts'

const openPalettes = new WeakMap<HTMLElement, CommandPaletteModal>()

export function openCommandPalette(
  root: HTMLElement,
  commands: CommandManager,
): void {
  const existing = openPalettes.get(root)
  if (existing) {
    existing.focus()
    return
  }
  const palette = new CommandPaletteModal(root, commands, () => {
    if (openPalettes.get(root) === palette) openPalettes.delete(root)
  })
  openPalettes.set(root, palette)
  palette.open()
}

export function filterCommands(
  commands: readonly Command[],
  query: string,
): Command[] {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return [...commands]
  return commands
    .map((command, order) => ({
      command,
      order,
      score: commandMatchScore(command, needle),
    }))
    .filter((entry) => entry.score >= 0)
    .sort((left, right) => left.score - right.score || left.order - right.order)
    .map((entry) => entry.command)
}

class CommandPaletteModal extends Modal {
  private readonly commands: CommandManager
  private readonly onClosed: () => void
  private readonly inputEl: HTMLInputElement
  private readonly listEl: HTMLElement
  private visibleCommands: Command[] = []
  private selectedIndex = 0

  constructor(
    root: HTMLElement,
    commands: CommandManager,
    onClosed: () => void,
  ) {
    super(root)
    this.commands = commands
    this.onClosed = onClosed
    this.contentEl.classList.add('command-palette-modal')

    this.inputEl = document.createElement('input')
    this.inputEl.type = 'search'
    this.inputEl.className = 'command-palette__input'
    this.inputEl.placeholder = '输入命令…'
    this.inputEl.autocomplete = 'off'
    this.inputEl.spellcheck = false
    this.inputEl.setAttribute('aria-label', '搜索命令')

    this.listEl = document.createElement('div')
    this.listEl.className = 'command-palette__list'
    this.listEl.setAttribute('role', 'listbox')
    this.contentEl.append(this.inputEl, this.listEl)

    this.inputEl.addEventListener('input', () => {
      this.selectedIndex = 0
      this.render()
    })
    this.inputEl.addEventListener('keydown', this.handleInputKeydown)
  }

  override onOpen(): void {
    this.render()
    this.focus()
  }

  override onClose(): void {
    this.onClosed()
  }

  focus(): void {
    this.inputEl.focus()
    this.inputEl.select()
  }

  private render(): void {
    this.visibleCommands = filterCommands(
      this.commands
        .listCommands()
        .filter((command) => this.commands.isCommandAvailable(command.id)),
      this.inputEl.value,
    )
    if (this.selectedIndex >= this.visibleCommands.length) {
      this.selectedIndex = Math.max(0, this.visibleCommands.length - 1)
    }

    if (this.visibleCommands.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'command-palette__empty'
      empty.textContent = '没有匹配的命令'
      this.listEl.replaceChildren(empty)
      return
    }

    const fragment = document.createDocumentFragment()
    this.visibleCommands.forEach((command, index) => {
      const item = document.createElement('button')
      item.type = 'button'
      item.className = 'command-palette__item'
      item.classList.toggle(
        'command-palette__item--selected',
        index === this.selectedIndex,
      )
      item.setAttribute('role', 'option')
      item.setAttribute('aria-selected', String(index === this.selectedIndex))

      const text = document.createElement('span')
      text.className = 'command-palette__text'
      const name = document.createElement('span')
      name.className = 'command-palette__name'
      name.textContent = command.name
      const id = document.createElement('span')
      id.className = 'command-palette__id'
      id.textContent = command.id
      text.append(name, id)
      item.appendChild(text)

      if (command.hotkeys?.length) {
        const hotkeys = document.createElement('span')
        hotkeys.className = 'command-palette__hotkeys'
        hotkeys.textContent = command.hotkeys.map(formatHotkey).join(' / ')
        item.appendChild(hotkeys)
      }

      item.addEventListener('pointerenter', () => {
        this.selectedIndex = index
        this.updateSelection()
      })
      item.addEventListener('click', () => this.execute(command))
      fragment.appendChild(item)
    })
    this.listEl.replaceChildren(fragment)
  }

  private readonly handleInputKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (this.visibleCommands.length === 0) return
      event.preventDefault()
      const delta = event.key === 'ArrowDown' ? 1 : -1
      this.selectedIndex =
        (this.selectedIndex + delta + this.visibleCommands.length) %
        this.visibleCommands.length
      this.updateSelection()
      return
    }
    if (event.key !== 'Enter') return
    const command = this.visibleCommands[this.selectedIndex]
    if (!command) return
    event.preventDefault()
    this.execute(command)
  }

  private updateSelection(): void {
    const items = this.listEl.querySelectorAll<HTMLElement>(
      '.command-palette__item',
    )
    items.forEach((item, index) => {
      const selected = index === this.selectedIndex
      item.classList.toggle('command-palette__item--selected', selected)
      item.setAttribute('aria-selected', String(selected))
      if (selected) item.scrollIntoView({ block: 'nearest' })
    })
  }

  private execute(command: Command): void {
    if (!this.commands.executeCommandById(command.id)) {
      this.render()
      return
    }
    this.close()
  }
}

function commandMatchScore(command: Command, needle: string): number {
  const name = command.name.toLocaleLowerCase()
  const id = command.id.toLocaleLowerCase()
  if (name.startsWith(needle)) return 0
  if (name.includes(needle)) return 1
  if (id.startsWith(needle)) return 2
  if (id.includes(needle)) return 3
  return -1
}
