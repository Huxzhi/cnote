import { formatHotkey, type CommandManager } from '../commands.ts'
import { Modal } from '../components/Modal.ts'
import type { PluginManager } from '../plugins/plugins.ts'
import { readAppearance, setTheme, THEMES, type ThemeId } from '../theme.ts'
import type { StorageLike } from '../workspace/workspace.ts'
import { Setting, SettingNotice } from './controls.ts'
import type { SettingsRegistry, SettingTab } from './registry.ts'

type CoreSection = 'appearance' | 'files' | 'hotkeys' | 'plugins'
type SectionId = CoreSection | `plugin:${string}`

export interface FileSettingsController {
  isBackgroundFileScanningEnabled(): boolean
  setBackgroundFileScanning(enabled: boolean): void
}

const openSettingsModals = new WeakMap<HTMLElement, SettingsModal>()

/** Obsidian 风格设置窗口：左侧分类，右侧由 SettingTab 渲染。 */
export class SettingsModal extends Modal {
  private readonly manager: PluginManager
  private readonly appearance: StorageLike
  private readonly commands: CommandManager
  private readonly registry: SettingsRegistry
  private readonly fileSettings: FileSettingsController
  private readonly onClosed: () => void
  private readonly sidebarEl: HTMLElement
  private readonly contentEl_: HTMLElement
  private activeSection: SectionId = 'appearance'
  private activeTab: SettingTab | null = null

  constructor(
    root: HTMLElement,
    manager: PluginManager,
    appearance: StorageLike,
    commands: CommandManager,
    registry: SettingsRegistry,
    fileSettings: FileSettingsController,
    onClosed: () => void,
  ) {
    super(root)
    this.manager = manager
    this.appearance = appearance
    this.commands = commands
    this.registry = registry
    this.fileSettings = fileSettings
    this.onClosed = onClosed
    this.contentEl.classList.add('settings-modal')
    this.sidebarEl = document.createElement('nav')
    this.sidebarEl.className = 'settings-sidebar'
    this.contentEl_ = document.createElement('section')
    this.contentEl_.className = 'settings-content'
    this.contentEl.append(this.sidebarEl, this.contentEl_)
    this.register(manager.on('change', () => this.refresh()))
    this.register(registry.on('change', () => this.handleTabsChanged()))
    this.refresh()
  }

  override onClose(): void {
    this.activeTab?.hide()
    this.activeTab = null
    this.onClosed()
  }

  private handleTabsChanged(): void {
    if (this.activeSection.startsWith('plugin:')) {
      const id = this.activeSection.slice('plugin:'.length)
      if (!this.registry.listSettingTabs().some((tab) => tab.id === id)) {
        this.activeSection = 'appearance'
      }
    }
    this.refresh()
  }

  private refresh(): void {
    this.renderSidebar()
    this.renderActiveSection()
  }

  private renderSidebar(): void {
    this.sidebarEl.replaceChildren()
    this.addSidebarTitle('设置')
    this.addSidebarItem('appearance', '外观')
    this.addSidebarItem('files', '文件')
    this.addSidebarItem('hotkeys', '快捷键')
    this.addSidebarItem('plugins', '插件')

    const tabs = this.registry.listSettingTabs()
    if (tabs.length === 0) return
    this.addSidebarTitle('插件选项')
    for (const tab of tabs) this.addSidebarItem(`plugin:${tab.id}`, tab.name)
  }

  private addSidebarTitle(title: string): void {
    const el = document.createElement('div')
    el.className = 'settings-sidebar__title'
    el.textContent = title
    this.sidebarEl.appendChild(el)
  }

  private addSidebarItem(id: SectionId, label: string): void {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'settings-sidebar__item'
    button.classList.toggle(
      'settings-sidebar__item--active',
      id === this.activeSection,
    )
    button.textContent = label
    button.addEventListener('click', () => {
      if (this.activeSection === id) return
      this.activeTab?.hide()
      this.activeTab = null
      this.activeSection = id
      this.refresh()
    })
    this.sidebarEl.appendChild(button)
  }

  private renderActiveSection(): void {
    this.contentEl_.replaceChildren()
    if (this.activeSection === 'appearance') this.renderAppearance()
    else if (this.activeSection === 'files') this.renderFiles()
    else if (this.activeSection === 'hotkeys') this.renderHotkeys()
    else if (this.activeSection === 'plugins') this.renderPlugins()
    else this.renderPluginTab(this.activeSection.slice('plugin:'.length))
  }

  private addHeading(title: string, description?: string): void {
    const heading = document.createElement('h2')
    heading.className = 'settings-view__heading'
    heading.textContent = title
    this.contentEl_.appendChild(heading)
    if (!description) return
    const desc = document.createElement('p')
    desc.className = 'settings-view__intro'
    desc.textContent = description
    this.contentEl_.appendChild(desc)
  }

  private renderAppearance(): void {
    this.addHeading('外观', '自定义 cnote 的显示方式。')
    new Setting(this.contentEl_)
      .setName('主题')
      .setDesc('选择界面的默认配色')
      .addDropdown((dropdown) => {
        for (const theme of THEMES) dropdown.addOption(theme.id, theme.name)
        dropdown
          .setValue(readAppearance(this.appearance).theme)
          .onChange((value) => setTheme(this.appearance, value as ThemeId))
      })
  }

  private renderHotkeys(): void {
    this.addHeading('快捷键', '查看命令及其当前的默认快捷键。')
    const commandList = document.createElement('div')
    commandList.className = 'settings-hotkeys'
    const commands = [...this.commands.listCommands()].sort((a, b) =>
      a.name.localeCompare(b.name, 'zh-CN'),
    )
    for (const command of commands) {
      const setting = new Setting(commandList)
        .setName(command.name)
        .setDesc(command.id)
      setting.settingEl.classList.add('settings-hotkeys__row')
      setting.infoEl.classList.add('settings-hotkeys__info')
      setting.descEl.classList.add('settings-hotkeys__id')
      setting.controlEl.classList.add('settings-hotkeys__bindings')
      if (command.hotkeys?.length) {
        for (const hotkey of command.hotkeys) {
          const key = document.createElement('kbd')
          key.className = 'settings-hotkeys__key'
          key.textContent = formatHotkey(hotkey)
          setting.controlEl.appendChild(key)
        }
      } else {
        const empty = document.createElement('span')
        empty.className = 'settings-hotkeys__empty'
        empty.textContent = '未设置'
        setting.controlEl.appendChild(empty)
      }
    }
    this.contentEl_.appendChild(commandList)
  }

  private renderFiles(): void {
    this.addHeading('文件', '控制当前浏览器设备如何维护文件索引和元数据。')
    new Setting(this.contentEl_)
      .setName('后台文件扫描')
      .setDesc(
        '开启后会在启动时和后台定期校验文件路径、外部修改及缺失的 metadata；关闭后只刷新当前打开的文件。',
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.fileSettings.isBackgroundFileScanningEnabled())
          .onChange((enabled) =>
            this.fileSettings.setBackgroundFileScanning(enabled),
          ),
      )
    new SettingNotice(this.contentEl_)
      .setTitle('设备设置')
      .setMessage(
        '该开关只保存在当前浏览器，不会写入 Vault 或同步到其他设备。首次没有可用索引，以及手动刷新或同步时，仍可能执行完整扫描。',
      )
  }

  private renderPlugins(): void {
    this.addHeading('插件', '启用或禁用可选插件。')
    new SettingNotice(this.contentEl_)
      .setTitle('配置位置')
      .setMessage(
        '插件状态和插件配置保存在当前 Vault 的 .cnote 目录，更改会立即生效。',
      )
    for (const { manifest, enabled } of this.manager.list()) {
      new Setting(this.contentEl_)
        .setName(manifest.name)
        .setDesc(manifest.description)
        .addToggle((toggle) =>
          toggle.setValue(enabled).onChange((value) => {
            if (value) void this.manager.enable(manifest.id)
            else this.manager.disable(manifest.id)
          }),
        )
    }
  }

  private renderPluginTab(id: string): void {
    const tab = this.registry
      .listSettingTabs()
      .find((candidate) => candidate.id === id)
    if (!tab) {
      this.activeSection = 'appearance'
      this.refresh()
      return
    }
    this.activeTab = tab
    tab.containerEl.replaceChildren()
    tab.display()
    this.contentEl_.appendChild(tab.containerEl)
  }
}

export function openSettingsModal(
  root: HTMLElement,
  manager: PluginManager,
  appearance: StorageLike,
  commands: CommandManager,
  registry: SettingsRegistry,
  fileSettings: FileSettingsController,
): void {
  const existing = openSettingsModals.get(root)
  if (existing) {
    existing.open()
    return
  }
  let modal: SettingsModal
  modal = new SettingsModal(
    root,
    manager,
    appearance,
    commands,
    registry,
    fileSettings,
    () => {
      if (openSettingsModals.get(root) === modal)
        openSettingsModals.delete(root)
    },
  )
  openSettingsModals.set(root, modal)
  modal.open()
}
