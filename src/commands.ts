export type HotkeyModifier = 'Mod' | 'Ctrl' | 'Meta' | 'Alt' | 'Shift'

export interface Hotkey {
  modifiers: HotkeyModifier[]
  key: string
}

export interface Command {
  id: string
  name: string
  hotkeys?: Hotkey[]
  callback?: () => void | Promise<void>
  /** checking=true 只检查可用性；false 执行命令。 */
  checkCallback?: (checking: boolean) => boolean
}

/** Obsidian 风格的全局命令与快捷键注册表。 */
export class CommandManager {
  private readonly commands = new Map<string, Command>()
  private readonly target: Document | null

  constructor(target: Document | null = defaultDocument()) {
    this.target = target && typeof target.addEventListener === 'function' ? target : null
    this.target?.addEventListener('keydown', this.handleKeydown, true)
  }

  addCommand(command: Command): () => void {
    if (this.commands.has(command.id)) {
      throw new Error(`Command "${command.id}" already registered`)
    }
    if (!command.callback && !command.checkCallback) {
      throw new Error(`Command "${command.id}" has no callback`)
    }
    this.commands.set(command.id, command)
    return () => {
      if (this.commands.get(command.id) === command) this.commands.delete(command.id)
    }
  }

  listCommands(): readonly Command[] {
    return [...this.commands.values()]
  }

  executeCommandById(id: string): boolean {
    const command = this.commands.get(id)
    if (!command) return false
    return this.execute(command)
  }

  isCommandAvailable(id: string): boolean {
    const command = this.commands.get(id)
    if (!command) return false
    return !command.checkCallback || command.checkCallback(true)
  }

  dispose(): void {
    this.target?.removeEventListener('keydown', this.handleKeydown, true)
    this.commands.clear()
  }

  private execute(command: Command): boolean {
    if (command.checkCallback) {
      if (!command.checkCallback(true)) return false
      command.checkCallback(false)
      return true
    }
    void command.callback?.()
    return true
  }

  private readonly handleKeydown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.isComposing || event.repeat) return
    const commands = [...this.commands.values()].reverse()
    for (const command of commands) {
      if (!command.hotkeys?.some((hotkey) => matchesHotkey(event, hotkey))) continue
      if (!this.execute(command)) continue
      event.preventDefault()
      event.stopPropagation()
      return
    }
  }
}

export function matchesHotkey(event: KeyboardEvent, hotkey: Hotkey): boolean {
  const modifiers = new Set(hotkey.modifiers)
  const mac = isMacPlatform()
  const modKey = mac ? event.metaKey : event.ctrlKey
  const expectsMod = modifiers.has('Mod')
  const expectsCtrl = modifiers.has('Ctrl') || (expectsMod && !mac)
  const expectsMeta = modifiers.has('Meta') || (expectsMod && mac)

  return normalizeKey(event.key) === normalizeKey(hotkey.key) &&
    event.ctrlKey === expectsCtrl &&
    event.metaKey === expectsMeta &&
    event.altKey === modifiers.has('Alt') &&
    event.shiftKey === modifiers.has('Shift') &&
    (!expectsMod || modKey)
}

export function formatHotkey(hotkey: Hotkey): string {
  const mac = isMacPlatform()
  const labels = hotkey.modifiers.map((modifier) => {
    if (modifier === 'Mod') return mac ? '⌘' : 'Ctrl'
    if (modifier === 'Meta') return mac ? '⌘' : 'Meta'
    if (modifier === 'Alt') return mac ? '⌥' : 'Alt'
    if (modifier === 'Shift') return mac ? '⇧' : 'Shift'
    return modifier
  })
  return mac ? `${labels.join('')}${hotkey.key.toUpperCase()}` : [...labels, hotkey.key.toUpperCase()].join('+')
}

function normalizeKey(key: string): string {
  return key.length === 1 ? key.toLowerCase() : key.toLowerCase()
}

function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform)
}

function defaultDocument(): Document | null {
  return typeof document !== 'undefined' && typeof document.addEventListener === 'function'
    ? document
    : null
}
