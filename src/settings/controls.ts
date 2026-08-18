export type SettingContent = string | DocumentFragment
export type SettingNoticeType = 'info' | 'warning' | 'error'
export type PathInputKind = 'any' | 'file' | 'folder'

export interface PathSuggestionEntry {
  path: string
  kind: 'file' | 'folder'
}

/** PathInput 只依赖公开 Vault 门面的只读文件树表面。 */
export interface PathSuggestionSource {
  whenReady(): Promise<void>
  getAllLoadedFiles(): readonly PathSuggestionEntry[]
}

type ChangeCallback<T> = (value: T) => void | Promise<void>

/** Obsidian 风格的设置行构建器。 */
export class Setting {
  readonly settingEl: HTMLElement
  readonly infoEl: HTMLElement
  readonly nameEl: HTMLElement
  readonly descEl: HTMLElement
  readonly controlEl: HTMLElement

  constructor(containerEl: HTMLElement) {
    this.settingEl = document.createElement('div')
    this.settingEl.className = 'settings-view__row'
    this.infoEl = document.createElement('div')
    this.infoEl.className = 'setting-item__info'
    this.nameEl = document.createElement('div')
    this.nameEl.className = 'settings-view__name'
    this.descEl = document.createElement('div')
    this.descEl.className = 'settings-view__desc'
    this.descEl.hidden = true
    this.controlEl = document.createElement('div')
    this.controlEl.className = 'setting-item__control'
    this.infoEl.append(this.nameEl, this.descEl)
    this.settingEl.append(this.infoEl, this.controlEl)
    containerEl.appendChild(this.settingEl)
  }

  setName(name: SettingContent): this {
    setElementContent(this.nameEl, name)
    return this
  }

  setDesc(description: SettingContent): this {
    setElementContent(this.descEl, description)
    this.descEl.hidden = this.descEl.childNodes.length === 0
    return this
  }

  setHeading(): this {
    this.settingEl.classList.add('setting-item--heading')
    return this
  }

  setClass(className: string): this {
    this.settingEl.classList.add(className)
    return this
  }

  setTooltip(tooltip: string): this {
    setTooltip(this.settingEl, tooltip)
    return this
  }

  setDisabled(disabled: boolean): this {
    this.settingEl.classList.toggle('setting-item--disabled', disabled)
    for (const control of this.controlEl.querySelectorAll<
      HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >('button, input, select, textarea')) {
      control.disabled = disabled
    }
    return this
  }

  /** 移除设置行及其事件监听器所在的 DOM。 */
  clear(): this {
    this.settingEl.remove()
    return this
  }

  then(callback: (setting: this) => void): this {
    callback(this)
    return this
  }

  addToggle(configure: (component: ToggleComponent) => void): this {
    configure(new ToggleComponent(this.controlEl))
    return this
  }

  addDropdown(configure: (component: DropdownComponent) => void): this {
    configure(new DropdownComponent(this.controlEl))
    return this
  }

  addText(configure: (component: TextComponent) => void): this {
    configure(new TextComponent(this.controlEl))
    return this
  }

  addPathInput(configure: (component: PathInputComponent) => void): this {
    configure(new PathInputComponent(this.controlEl))
    return this
  }

  addSearch(configure: (component: SearchComponent) => void): this {
    configure(new SearchComponent(this.controlEl))
    return this
  }

  addTextArea(configure: (component: TextAreaComponent) => void): this {
    configure(new TextAreaComponent(this.controlEl))
    return this
  }

  addSlider(configure: (component: SliderComponent) => void): this {
    configure(new SliderComponent(this.controlEl))
    return this
  }

  addColorPicker(configure: (component: ColorComponent) => void): this {
    configure(new ColorComponent(this.controlEl))
    return this
  }

  addButton(configure: (component: ButtonComponent) => void): this {
    configure(new ButtonComponent(this.controlEl))
    return this
  }
}

/** 设置页内的常驻提示框；与自动消失的全局 Notice 不同。 */
export class SettingNotice {
  readonly noticeEl: HTMLElement
  readonly titleEl: HTMLElement
  readonly messageEl: HTMLElement

  constructor(containerEl: HTMLElement) {
    this.noticeEl = document.createElement('aside')
    this.noticeEl.className = 'setting-notice setting-notice--info'
    this.noticeEl.setAttribute('role', 'note')
    this.titleEl = document.createElement('div')
    this.titleEl.className = 'setting-notice__title'
    this.titleEl.hidden = true
    this.messageEl = document.createElement('div')
    this.messageEl.className = 'setting-notice__message'
    this.noticeEl.append(this.titleEl, this.messageEl)
    containerEl.appendChild(this.noticeEl)
  }

  setTitle(title: SettingContent): this {
    setElementContent(this.titleEl, title)
    this.titleEl.hidden = this.titleEl.childNodes.length === 0
    return this
  }

  setMessage(message: SettingContent): this {
    setElementContent(this.messageEl, message)
    return this
  }

  setType(type: SettingNoticeType): this {
    this.noticeEl.classList.remove(
      'setting-notice--info',
      'setting-notice--warning',
      'setting-notice--error',
    )
    this.noticeEl.classList.add(`setting-notice--${type}`)
    this.noticeEl.setAttribute('role', type === 'error' ? 'alert' : 'note')
    return this
  }

  setClass(className: string): this {
    this.noticeEl.classList.add(className)
    return this
  }
}

export class ToggleComponent {
  readonly toggleEl: HTMLInputElement
  readonly containerEl: HTMLLabelElement

  constructor(containerEl: HTMLElement) {
    this.containerEl = document.createElement('label')
    this.containerEl.className = 'setting-item__toggle'
    this.toggleEl = document.createElement('input')
    this.toggleEl.type = 'checkbox'
    this.toggleEl.className = 'setting-item__toggle-input'
    const trackEl = document.createElement('span')
    trackEl.className = 'setting-item__toggle-track'
    trackEl.setAttribute('aria-hidden', 'true')
    this.containerEl.append(this.toggleEl, trackEl)
    containerEl.appendChild(this.containerEl)
  }

  getValue(): boolean {
    return this.toggleEl.checked
  }

  setValue(value: boolean): this {
    this.toggleEl.checked = value
    return this
  }

  setDisabled(disabled: boolean): this {
    this.toggleEl.disabled = disabled
    return this
  }

  setTooltip(tooltip: string): this {
    setTooltip(this.containerEl, tooltip)
    return this
  }

  onChange(callback: ChangeCallback<boolean>): this {
    this.toggleEl.addEventListener('change', () => void callback(this.getValue()))
    return this
  }
}

export class DropdownComponent {
  readonly selectEl: HTMLSelectElement

  constructor(containerEl: HTMLElement) {
    this.selectEl = document.createElement('select')
    this.selectEl.className = 'settings-view__select'
    containerEl.appendChild(this.selectEl)
  }

  getValue(): string {
    return this.selectEl.value
  }

  addOption(value: string, display: string): this {
    const option = document.createElement('option')
    option.value = value
    option.textContent = display
    this.selectEl.appendChild(option)
    return this
  }

  addOptions(options: Readonly<Record<string, string>>): this {
    for (const [value, display] of Object.entries(options))
      this.addOption(value, display)
    return this
  }

  setValue(value: string): this {
    this.selectEl.value = value
    return this
  }

  setDisabled(disabled: boolean): this {
    this.selectEl.disabled = disabled
    return this
  }

  setTooltip(tooltip: string): this {
    setTooltip(this.selectEl, tooltip)
    return this
  }

  onChange(callback: ChangeCallback<string>): this {
    this.selectEl.addEventListener('change', () => void callback(this.getValue()))
    return this
  }
}

export class TextComponent {
  readonly inputEl: HTMLInputElement

  constructor(containerEl: HTMLElement) {
    this.inputEl = document.createElement('input')
    this.inputEl.type = 'text'
    this.inputEl.className = 'setting-item__text'
    containerEl.appendChild(this.inputEl)
  }

  getValue(): string {
    return this.inputEl.value
  }

  setValue(value: string): this {
    this.inputEl.value = value
    return this
  }

  setPlaceholder(placeholder: string): this {
    this.inputEl.placeholder = placeholder
    return this
  }

  setInputType(type: 'text' | 'password' | 'url'): this {
    this.inputEl.type = type
    return this
  }

  setDisabled(disabled: boolean): this {
    this.inputEl.disabled = disabled
    return this
  }

  setTooltip(tooltip: string): this {
    setTooltip(this.inputEl, tooltip)
    return this
  }

  onChange(callback: ChangeCallback<string>): this {
    this.inputEl.addEventListener('input', () => void callback(this.getValue()))
    return this
  }
}

export class SearchComponent extends TextComponent {
  constructor(containerEl: HTMLElement) {
    super(containerEl)
    this.inputEl.type = 'search'
    this.inputEl.classList.add('setting-item__search')
  }
}

let nextPathInputId = 0

/** 从 Vault 文件树自动补全文件或文件夹路径的文本输入框。 */
export class PathInputComponent extends TextComponent {
  readonly containerEl: HTMLElement
  readonly suggestionEl: HTMLElement
  private source: PathSuggestionSource | null = null
  private kind: PathInputKind = 'any'
  private extensions: Set<string> | null = null
  private limit = 50
  private suggestions: PathSuggestionEntry[] = []
  private activeIndex = -1
  private requestId = 0

  constructor(containerEl: HTMLElement) {
    super(containerEl)
    const id = `setting-path-suggestions-${++nextPathInputId}`
    this.containerEl = document.createElement('div')
    this.containerEl.className = 'setting-item__path-input'
    this.inputEl.replaceWith(this.containerEl)
    this.inputEl.autocomplete = 'off'
    this.inputEl.spellcheck = false
    this.inputEl.setAttribute('role', 'combobox')
    this.inputEl.setAttribute('aria-autocomplete', 'list')
    this.inputEl.setAttribute('aria-expanded', 'false')
    this.inputEl.setAttribute('aria-controls', id)
    this.suggestionEl = document.createElement('div')
    this.suggestionEl.id = id
    this.suggestionEl.className = 'setting-item__suggestions'
    this.suggestionEl.setAttribute('role', 'listbox')
    this.suggestionEl.hidden = true
    this.containerEl.append(this.inputEl, this.suggestionEl)

    this.inputEl.addEventListener('focus', () => void this.refreshSuggestions())
    this.inputEl.addEventListener('input', () => void this.refreshSuggestions())
    this.inputEl.addEventListener('keydown', (event) => this.handleKeydown(event))
    this.inputEl.addEventListener('blur', () => {
      // 让建议项的 pointerdown 先于 blur 完成选择。
      window.setTimeout(() => this.closeSuggestions(), 0)
    })
  }

  setSource(source: PathSuggestionSource): this {
    this.source = source
    if (document.activeElement === this.inputEl)
      void this.refreshSuggestions()
    return this
  }

  setVault(source: PathSuggestionSource): this {
    return this.setSource(source)
  }

  setPathKind(kind: PathInputKind): this {
    this.kind = kind
    if (document.activeElement === this.inputEl)
      void this.refreshSuggestions()
    return this
  }

  /** 仅对文件生效；支持 ['md'] 或 ['.md']。空数组表示不过滤。 */
  setExtensions(extensions: readonly string[]): this {
    this.extensions = extensions.length === 0
      ? null
      : new Set(extensions.map(normalizeExtension).filter(Boolean))
    if (document.activeElement === this.inputEl)
      void this.refreshSuggestions()
    return this
  }

  setSuggestionLimit(limit: number): this {
    this.limit = Math.max(1, Math.floor(limit))
    return this
  }

  override setDisabled(disabled: boolean): this {
    super.setDisabled(disabled)
    if (disabled) this.closeSuggestions()
    return this
  }

  private async refreshSuggestions(): Promise<void> {
    const source = this.source
    if (!source || this.inputEl.disabled) {
      this.closeSuggestions()
      return
    }
    const requestId = ++this.requestId
    try {
      await source.whenReady()
    } catch {
      if (requestId === this.requestId) this.closeSuggestions()
      return
    }
    if (requestId !== this.requestId || !this.containerEl.isConnected) return

    const query = this.getValue().trim().toLocaleLowerCase()
    this.suggestions = source
      .getAllLoadedFiles()
      .filter((entry) => this.accepts(entry))
      .map((entry) => ({ entry, score: scorePath(entry.path, query) }))
      .filter((candidate) => Number.isFinite(candidate.score))
      .sort((left, right) =>
        left.score - right.score ||
        left.entry.path.localeCompare(right.entry.path),
      )
      .slice(0, this.limit)
      .map((candidate) => candidate.entry)
    this.activeIndex = -1
    this.renderSuggestions()
  }

  private accepts(entry: PathSuggestionEntry): boolean {
    if (this.kind !== 'any' && entry.kind !== this.kind) return false
    if (entry.kind !== 'file' || !this.extensions) return true
    const dot = entry.path.lastIndexOf('.')
    const extension = dot < 0 ? '' : entry.path.slice(dot + 1).toLocaleLowerCase()
    return this.extensions.has(extension)
  }

  private renderSuggestions(): void {
    this.suggestionEl.replaceChildren()
    if (this.suggestions.length === 0) {
      this.closeSuggestions()
      return
    }
    this.suggestions.forEach((entry, index) => {
      const option = document.createElement('button')
      option.type = 'button'
      option.id = `${this.suggestionEl.id}-${index}`
      option.className = 'setting-item__suggestion'
      option.setAttribute('role', 'option')
      option.setAttribute('aria-selected', 'false')
      const pathEl = document.createElement('span')
      pathEl.className = 'setting-item__suggestion-path'
      pathEl.textContent = entry.path
      const kindEl = document.createElement('span')
      kindEl.className = 'setting-item__suggestion-kind'
      kindEl.textContent = entry.kind === 'folder' ? '文件夹' : '文件'
      option.append(pathEl, kindEl)
      option.addEventListener('pointerdown', (event) => {
        event.preventDefault()
        this.chooseSuggestion(index)
      })
      this.suggestionEl.appendChild(option)
    })
    this.suggestionEl.hidden = false
    this.inputEl.setAttribute('aria-expanded', 'true')
  }

  private handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      this.closeSuggestions()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (this.suggestions.length === 0) return
      event.preventDefault()
      const direction = event.key === 'ArrowDown' ? 1 : -1
      const next = this.activeIndex + direction
      this.activeIndex = next < 0
        ? this.suggestions.length - 1
        : next % this.suggestions.length
      this.updateActiveSuggestion()
      return
    }
    if (event.key === 'Enter' && this.activeIndex >= 0) {
      event.preventDefault()
      this.chooseSuggestion(this.activeIndex)
    }
  }

  private updateActiveSuggestion(): void {
    const options = this.suggestionEl.querySelectorAll<HTMLButtonElement>(
      '.setting-item__suggestion',
    )
    options.forEach((option, index) => {
      const active = index === this.activeIndex
      option.classList.toggle('setting-item__suggestion--active', active)
      option.setAttribute('aria-selected', String(active))
      if (active) {
        this.inputEl.setAttribute('aria-activedescendant', option.id)
        option.scrollIntoView({ block: 'nearest' })
      }
    })
  }

  private chooseSuggestion(index: number): void {
    const entry = this.suggestions[index]
    if (!entry) return
    this.inputEl.value = entry.path
    this.inputEl.dispatchEvent(new Event('input', { bubbles: true }))
    this.closeSuggestions()
    this.inputEl.focus()
  }

  private closeSuggestions(): void {
    this.requestId++
    this.suggestions = []
    this.activeIndex = -1
    this.suggestionEl.hidden = true
    this.suggestionEl.replaceChildren()
    this.inputEl.setAttribute('aria-expanded', 'false')
    this.inputEl.removeAttribute('aria-activedescendant')
  }
}

export class TextAreaComponent {
  readonly inputEl: HTMLTextAreaElement

  constructor(containerEl: HTMLElement) {
    this.inputEl = document.createElement('textarea')
    this.inputEl.className = 'setting-item__textarea'
    containerEl.appendChild(this.inputEl)
  }

  getValue(): string {
    return this.inputEl.value
  }

  setValue(value: string): this {
    this.inputEl.value = value
    return this
  }

  setPlaceholder(placeholder: string): this {
    this.inputEl.placeholder = placeholder
    return this
  }

  setDisabled(disabled: boolean): this {
    this.inputEl.disabled = disabled
    return this
  }

  setTooltip(tooltip: string): this {
    setTooltip(this.inputEl, tooltip)
    return this
  }

  onChange(callback: ChangeCallback<string>): this {
    this.inputEl.addEventListener('input', () => void callback(this.getValue()))
    return this
  }
}

export class SliderComponent {
  readonly sliderEl: HTMLInputElement
  readonly valueEl: HTMLOutputElement

  constructor(containerEl: HTMLElement) {
    const wrapperEl = document.createElement('div')
    wrapperEl.className = 'setting-item__slider'
    this.sliderEl = document.createElement('input')
    this.sliderEl.type = 'range'
    this.valueEl = document.createElement('output')
    this.valueEl.className = 'setting-item__slider-value'
    this.valueEl.hidden = true
    wrapperEl.append(this.sliderEl, this.valueEl)
    containerEl.appendChild(wrapperEl)
  }

  getValue(): number {
    return this.sliderEl.valueAsNumber
  }

  setValue(value: number): this {
    this.sliderEl.valueAsNumber = value
    this.updateValueLabel()
    return this
  }

  setLimits(min: number, max: number, step = 1): this {
    this.sliderEl.min = String(min)
    this.sliderEl.max = String(max)
    this.sliderEl.step = String(step)
    return this
  }

  setDynamicTooltip(enabled = true): this {
    this.valueEl.hidden = !enabled
    this.updateValueLabel()
    return this
  }

  setDisabled(disabled: boolean): this {
    this.sliderEl.disabled = disabled
    return this
  }

  setTooltip(tooltip: string): this {
    setTooltip(this.sliderEl, tooltip)
    return this
  }

  onChange(callback: ChangeCallback<number>): this {
    this.sliderEl.addEventListener('input', () => {
      this.updateValueLabel()
      void callback(this.getValue())
    })
    return this
  }

  private updateValueLabel(): void {
    this.valueEl.value = String(this.getValue())
    this.valueEl.textContent = this.valueEl.value
  }
}

export class ColorComponent {
  readonly inputEl: HTMLInputElement

  constructor(containerEl: HTMLElement) {
    this.inputEl = document.createElement('input')
    this.inputEl.type = 'color'
    this.inputEl.className = 'setting-item__color'
    containerEl.appendChild(this.inputEl)
  }

  getValue(): string {
    return this.inputEl.value
  }

  setValue(value: string): this {
    this.inputEl.value = value
    return this
  }

  setDisabled(disabled: boolean): this {
    this.inputEl.disabled = disabled
    return this
  }

  setTooltip(tooltip: string): this {
    setTooltip(this.inputEl, tooltip)
    return this
  }

  onChange(callback: ChangeCallback<string>): this {
    this.inputEl.addEventListener('input', () => void callback(this.getValue()))
    return this
  }
}

export class ButtonComponent {
  readonly buttonEl: HTMLButtonElement

  constructor(containerEl: HTMLElement) {
    this.buttonEl = document.createElement('button')
    this.buttonEl.type = 'button'
    this.buttonEl.className = 'setting-item__button'
    containerEl.appendChild(this.buttonEl)
  }

  setButtonText(text: string): this {
    this.buttonEl.textContent = text
    return this
  }

  setDisabled(disabled: boolean): this {
    this.buttonEl.disabled = disabled
    return this
  }

  setTooltip(tooltip: string): this {
    setTooltip(this.buttonEl, tooltip)
    return this
  }

  setClass(className: string): this {
    this.buttonEl.classList.add(className)
    return this
  }

  setCta(): this {
    this.buttonEl.classList.add('setting-item__button--cta')
    return this
  }

  setWarning(): this {
    this.buttonEl.classList.add('setting-item__button--warning')
    return this
  }

  onClick(callback: () => void | Promise<void>): this {
    this.buttonEl.addEventListener('click', () => void callback())
    return this
  }
}

function setElementContent(element: HTMLElement, content: SettingContent): void {
  if (typeof content === 'string') element.textContent = content
  else element.replaceChildren(content)
}

function setTooltip(element: HTMLElement, tooltip: string): void {
  if (tooltip) element.title = tooltip
  else element.removeAttribute('title')
}

function normalizeExtension(extension: string): string {
  return extension.trim().replace(/^\./, '').toLocaleLowerCase()
}

function scorePath(path: string, query: string): number {
  if (!query) return 3
  const normalized = path.toLocaleLowerCase()
  if (normalized.startsWith(query)) return 0
  const name = normalized.slice(normalized.lastIndexOf('/') + 1)
  if (name.startsWith(query)) return 1
  if (normalized.includes(query)) return 2
  return Number.POSITIVE_INFINITY
}
