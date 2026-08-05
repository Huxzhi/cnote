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
    this.controlEl = document.createElement('div')
    this.controlEl.className = 'setting-item__control'
    this.infoEl.append(this.nameEl, this.descEl)
    this.settingEl.append(this.infoEl, this.controlEl)
    containerEl.appendChild(this.settingEl)
  }

  setName(name: string): this {
    this.nameEl.textContent = name
    return this
  }

  setDesc(description: string): this {
    this.descEl.textContent = description
    this.descEl.hidden = description === ''
    return this
  }

  setHeading(): this {
    this.settingEl.classList.add('setting-item--heading')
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

  addButton(configure: (component: ButtonComponent) => void): this {
    configure(new ButtonComponent(this.controlEl))
    return this
  }
}

export class ToggleComponent {
  readonly toggleEl: HTMLInputElement

  constructor(containerEl: HTMLElement) {
    this.toggleEl = document.createElement('input')
    this.toggleEl.type = 'checkbox'
    containerEl.appendChild(this.toggleEl)
  }

  setValue(value: boolean): this {
    this.toggleEl.checked = value
    return this
  }

  setDisabled(disabled: boolean): this {
    this.toggleEl.disabled = disabled
    return this
  }

  onChange(callback: (value: boolean) => void | Promise<void>): this {
    this.toggleEl.addEventListener('change', () => void callback(this.toggleEl.checked))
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

  addOption(value: string, display: string): this {
    const option = document.createElement('option')
    option.value = value
    option.textContent = display
    this.selectEl.appendChild(option)
    return this
  }

  addOptions(options: Record<string, string>): this {
    for (const [value, display] of Object.entries(options)) this.addOption(value, display)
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

  onChange(callback: (value: string) => void | Promise<void>): this {
    this.selectEl.addEventListener('change', () => void callback(this.selectEl.value))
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

  onChange(callback: (value: string) => void | Promise<void>): this {
    this.inputEl.addEventListener('input', () => void callback(this.inputEl.value))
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
