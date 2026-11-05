import type { WikiLinkPathFormat } from '../metadata/wikiLinkPath.ts'
import { formatHotkey, type CommandManager } from '../commands.ts'
import { Modal } from '../components/Modal.ts'
import type { PluginManager } from '../plugins/plugins.ts'
import {
  exportTheme,
  getAppearanceThemeSize,
  getAppearanceThemeValue,
  importTheme,
  readAppearance,
  resetThemeExtension,
  setBackgroundOpacity,
  setTheme,
  setThemeExtensionName,
  setThemeVariable,
  THEMES,
  type ThemeId,
} from '../theme.ts'
import {
  DEFAULT_THEME_EXTENSION_NAME,
  THEME_COLOR_CONTROLS,
  THEME_SIZE_CONTROLS,
} from '../themeExtension.ts'
import type { StorageLike } from '../workspace/model.ts'
import { Setting, SettingNotice, type PathSuggestionSource } from './controls.ts'
import type { SettingsRegistry, SettingTab } from './registry.ts'
import {
  DEFAULT_FILE_EXCLUDE_PATTERNS,
  parseFileExcludePatterns,
} from '../vault/config.ts'

type CoreSection = 'appearance' | 'editor' | 'files' | 'hotkeys' | 'plugins'
type SectionId = CoreSection | `plugin:${string}`

export interface FileSettingsController {
  getLinkPathFormat(): WikiLinkPathFormat
  setLinkPathFormat(format: WikiLinkPathFormat): void
  isUpdateLinksOnRenameEnabled(): boolean
  setUpdateLinksOnRename(enabled: boolean): void
  exportCache(): Promise<void>
  isBackgroundFileScanningEnabled(): boolean
  setBackgroundFileScanning(enabled: boolean): void
  getFileExcludePatterns(): readonly string[]
  setFileExcludePatterns(patterns: readonly string[]): void
  getMetadataCachePath(): string
  setMetadataCachePath(path: string): string
}

export interface AppearanceSettingsController {
  getBackgroundImages(): readonly { name: string; path: string }[]
  getBackgroundImageUrl(): string | null
  importBackgroundImage(file: File): Promise<void>
  selectBackgroundImage(path: string | null): Promise<void>
}

export interface EditorSettingsController {
  getParagraphIndentSize(): 0 | 2 | 4
  setParagraphIndentSize(size: 0 | 2 | 4): void
  isPasteLinkTitleEnabled(): boolean
  setPasteLinkTitle(enabled: boolean): void
  isChineseBracketConversionEnabled(): boolean
  setChineseBracketConversion(enabled: boolean): void
  isTextHighlightEnabled(): boolean
  setTextHighlight(enabled: boolean): void
  getFolderSuggestionSource(): PathSuggestionSource
  getDateIgnoredFolders(): readonly string[]
  setDateIgnoredFolders(folders: readonly string[]): void
  isDefaultBacklinksAtBottomEnabled(): boolean
  setDefaultBacklinksAtBottom(enabled: boolean): void
  isDefaultSameTagFilesAtBottomEnabled(): boolean
  setDefaultSameTagFilesAtBottom(enabled: boolean): void
}

const openSettingsModals = new WeakMap<HTMLElement, SettingsModal>()
const MAX_BACKGROUND_IMAGE_SIZE = 12 * 1024 * 1024

/** Obsidian 风格设置窗口：左侧分类，右侧由 SettingTab 渲染。 */
export class SettingsModal extends Modal {
  private readonly manager: PluginManager
  private readonly appearance: StorageLike
  private readonly commands: CommandManager
  private readonly registry: SettingsRegistry
  private readonly appearanceSettings: AppearanceSettingsController
  private readonly fileSettings: FileSettingsController
  private readonly editorSettings: EditorSettingsController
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
    appearanceSettings: AppearanceSettingsController,
    fileSettings: FileSettingsController,
    editorSettings: EditorSettingsController,
    onClosed: () => void,
  ) {
    super(root)
    this.manager = manager
    this.appearance = appearance
    this.commands = commands
    this.registry = registry
    this.appearanceSettings = appearanceSettings
    this.fileSettings = fileSettings
    this.editorSettings = editorSettings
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
    this.addSidebarItem('editor', '编辑')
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
    else if (this.activeSection === 'editor') this.renderEditor()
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
    const appearance = readAppearance(this.appearance)
    new Setting(this.contentEl_)
      .setName('主题')
      .setDesc('选择界面的默认配色')
      .addDropdown((dropdown) => {
        for (const theme of THEMES) dropdown.addOption(theme.id, theme.name)
        dropdown
          .setValue(appearance.theme)
          .onChange((value) => {
            setTheme(this.appearance, value as ThemeId)
            this.renderActiveSection()
          })
      })

    new Setting(this.contentEl_)
      .setName('主题扩展')
      .setDesc('下列修改只保存相对内置主题的覆盖值。')
      .setHeading()

    new Setting(this.contentEl_)
      .setName('主题名称')
      .setDesc('用于导出的主题文件名和主题说明')
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_THEME_EXTENSION_NAME)
          .setValue(
            appearance.themeExtension?.name ?? DEFAULT_THEME_EXTENSION_NAME,
          )
          .onChange((value) =>
            setThemeExtensionName(this.appearance, value),
          ),
      )

    for (const control of THEME_COLOR_CONTROLS) {
      new Setting(this.contentEl_)
        .setName(control.name)
        .setDesc(control.description)
        .addColorPicker((picker) =>
          picker
            .setValue(getAppearanceThemeValue(appearance, control.variable))
            .onChange((value) =>
              setThemeVariable(this.appearance, control.variable, value),
            ),
        )
    }

    for (const control of THEME_SIZE_CONTROLS) {
      new Setting(this.contentEl_)
        .setName(control.name)
        .setDesc(control.description)
        .addSlider((slider) =>
          slider
            .setLimits(control.min, control.max, control.step)
            .setValue(getAppearanceThemeSize(appearance, control.variable))
            .setDynamicTooltip()
            .onChange((value) =>
              setThemeVariable(
                this.appearance,
                control.variable,
                `${value}${control.unit}`,
              ),
            ),
        )
    }

    const themeFileSetting = new Setting(this.contentEl_)
      .setName('主题文件')
      .setDesc('导入或导出 cnote 主题 JSON；恢复默认只清除自定义覆盖。')
    const themeFileInput = document.createElement('input')
    themeFileInput.type = 'file'
    themeFileInput.accept = '.json,application/json'
    themeFileInput.hidden = true
    themeFileInput.setAttribute('aria-label', '导入 cnote 主题')
    themeFileSetting.controlEl.appendChild(themeFileInput)
    themeFileSetting.addButton((button) =>
      button
        .setButtonText('导入')
        .onClick(() => themeFileInput.click()),
    )
    themeFileSetting.addButton((button) =>
      button
        .setButtonText('导出')
        .setCta()
        .onClick(() => {
          const current = readAppearance(this.appearance)
          downloadTextFile(
            `${sanitizeFileName(
              current.themeExtension?.name ?? DEFAULT_THEME_EXTENSION_NAME,
            )}.cnote-theme.json`,
            exportTheme(this.appearance),
          )
        }),
    )
    themeFileSetting.addButton((button) =>
      button
        .setButtonText('恢复默认')
        .setDisabled(!appearance.themeExtension)
        .setWarning()
        .onClick(() => {
          resetThemeExtension(this.appearance)
          this.renderActiveSection()
        }),
    )
    themeFileInput.addEventListener('change', () => {
      const file = themeFileInput.files?.[0]
      if (!file) return
      void file
        .text()
        .then((source) => {
          importTheme(this.appearance, source)
          this.renderActiveSection()
        })
        .catch((error: unknown) => {
          themeFileSetting.setDesc(
            error instanceof Error ? error.message : '主题导入失败。',
          )
          themeFileSetting.descEl.classList.add('settings-view__desc--error')
        })
        .finally(() => {
          themeFileInput.value = ''
        })
    })

    new Setting(this.contentEl_)
      .setName('背景')
      .setDesc('背景图片独立于主题扩展，可与任何主题组合。')
      .setHeading()

    const savedBackgrounds = this.appearanceSettings.getBackgroundImages()
    new Setting(this.contentEl_)
      .setName('已保存背景')
      .setDesc('图片保存在当前 Vault 的 .cnote/backgrounds 中。')
      .addDropdown((dropdown) => {
        dropdown.addOption('', '无背景')
        for (const image of savedBackgrounds)
          dropdown.addOption(image.path, image.name)
        dropdown
          .setValue(appearance.backgroundImagePath ?? '')
          .onChange(async (path) => {
            await this.appearanceSettings.selectBackgroundImage(path || null)
            this.renderActiveSection()
          })
      })

    const imageSetting = new Setting(this.contentEl_)
      .setName('添加背景图片')
      .setDesc(
        appearance.backgroundImageName
          ? `当前图片：${appearance.backgroundImageName}`
          : '选择图片后会复制到 .cnote/backgrounds，最大 12 MB。',
      )
      .setClass('setting-item--background-image')
    const previewEl = document.createElement('div')
    previewEl.className = 'settings-background-preview'
    previewEl.setAttribute('aria-label', '背景图片预览')
    const backgroundImageUrl = this.appearanceSettings.getBackgroundImageUrl()
    if (backgroundImageUrl) {
      previewEl.style.backgroundImage = `url("${backgroundImageUrl}")`
    } else {
      previewEl.classList.add('settings-background-preview--empty')
      previewEl.textContent = '无背景'
    }
    imageSetting.controlEl.appendChild(previewEl)

    const fileInput = document.createElement('input')
    fileInput.type = 'file'
    fileInput.accept = 'image/*'
    fileInput.className = 'settings-background-file-input'
    fileInput.setAttribute('aria-label', '选择自定义背景图片')
    imageSetting.controlEl.appendChild(fileInput)
    imageSetting.addButton((button) =>
      button
        .setButtonText('选择并复制')
        .onClick(() => fileInput.click()),
    )
    imageSetting.addButton((button) =>
      button
        .setButtonText('关闭背景')
        .setDisabled(!appearance.backgroundImagePath)
        .setWarning()
        .onClick(async () => {
          await this.appearanceSettings.selectBackgroundImage(null)
          this.renderActiveSection()
        }),
    )
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0]
      if (!file) return
      if (!file.type.startsWith('image/')) {
        imageSetting.setDesc('请选择有效的图片文件。')
        imageSetting.descEl.classList.add('settings-view__desc--error')
        fileInput.value = ''
        return
      }
      if (file.size > MAX_BACKGROUND_IMAGE_SIZE) {
        imageSetting.setDesc('图片超过 12 MB，请选择体积更小的文件。')
        imageSetting.descEl.classList.add('settings-view__desc--error')
        fileInput.value = ''
        return
      }
      void this.appearanceSettings
        .importBackgroundImage(file)
        .then(() => {
          this.renderActiveSection()
        })
        .catch((error: unknown) => {
          imageSetting.setDesc(
            error instanceof Error ? error.message : '复制图片失败，请重试。',
          )
          imageSetting.descEl.classList.add('settings-view__desc--error')
        })
        .finally(() => {
          fileInput.value = ''
        })
    })

    new Setting(this.contentEl_)
      .setName('背景图片不透明度')
      .setDesc('只控制图片本身：0% 隐藏，100% 完全显示。文字清晰度可在主题扩展中通过「正文底色不透明度」单独调整。')
      .setDisabled(!appearance.backgroundImagePath)
      .addSlider((slider) =>
        slider
          .setLimits(0, 100, 1)
          .setValue(appearance.backgroundOpacity)
          .setDynamicTooltip()
          .setDisabled(!appearance.backgroundImagePath)
          .onChange((value) =>
            setBackgroundOpacity(this.appearance, value),
          ),
      )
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
    this.addHeading('文件', '管理文件操作、Vault 配置和当前浏览器的索引维护。')
    new Setting(this.contentEl_)
      .setName('重命名时自动更新双链')
      .setDesc('默认开启。应用内重命名或移动文件、文件夹成功后，更新已索引 Markdown 中指向它们的双链。关闭后若检测到入链，会询问本次是否更新；没有入链则直接重命名。设置立即生效并保存在当前 Vault。')
      .addToggle(toggle => toggle
        .setValue(this.fileSettings.isUpdateLinksOnRenameEnabled())
        .onChange(enabled => this.fileSettings.setUpdateLinksOnRename(enabled)))
    new Setting(this.contentEl_)
      .setName('更新双链的路径格式')
      .setDesc('重命名或移动时使用。短链默认开启：名称唯一时只使用文件名；有重名时使用从库根目录开始的完整路径。相对路径以链接所在笔记为起点。')
      .addDropdown(dropdown => dropdown.addOption('short', '短链（默认）').addOption('relative', '相对路径').addOption('absolute', '从库根目录开始的路径')
        .setValue(this.fileSettings.getLinkPathFormat())
        .onChange(value => this.fileSettings.setLinkPathFormat(value === 'relative' || value === 'absolute' ? value : 'short')))
    let cachePathDraft = this.fileSettings.getMetadataCachePath()
    let cachePathInput: HTMLInputElement | null = null
    new Setting(this.contentEl_)
      .setName('Metadata Cache 位置')
      .setDesc(
        '保存在当前 Vault 的 .cnote 目录中。修改后将在下次打开该 Vault 时生效。',
      )
      .addText((text) => {
        cachePathInput = text.inputEl
        text
          .setPlaceholder('.cnote/metadataCache')
          .setValue(cachePathDraft)
          .onChange((value) => {
            cachePathDraft = value
          })
      })
      .addButton((button) =>
        button
          .setButtonText('应用')
          .onClick(() => {
            cachePathDraft = this.fileSettings.setMetadataCachePath(
              cachePathDraft,
            )
            if (cachePathInput) cachePathInput.value = cachePathDraft
          }),
      )
    new Setting(this.contentEl_)
      .setName('导出 Metadata Cache')
      .setDesc(
        `将 path 与 metadata 数据增量导出到 ${this.fileSettings.getMetadataCachePath()}。`,
      )
      .addButton((button) =>
        button
          .setButtonText('导出到 .cnote')
          .setCta()
          .onClick(async () => {
            button.setDisabled(true).setButtonText('正在导出…')
            try {
              await this.fileSettings.exportCache()
            } finally {
              button.setDisabled(false).setButtonText('导出到 .cnote')
            }
          }),
      )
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
        '后台扫描开关只保存在当前浏览器，不会写入 Vault 或同步到其他设备。',
      )
    let excludeDraft = this.fileSettings.getFileExcludePatterns().join('\n')
    let excludeInput: HTMLTextAreaElement | null = null
    new Setting(this.contentEl_)
      .setName('文件排除规则')
      .setDesc(
        '每行填写一个文件或目录名称，支持 * 和 ? 通配符。匹配路径中的任意一级名称后，该项及其后代不会进入文件树和 metadata。应用后会重新校验缓存；.cnote 始终排除。',
      )
      .addTextArea((text) => {
        excludeInput = text.inputEl
        text
          .setPlaceholder(DEFAULT_FILE_EXCLUDE_PATTERNS.join('\n'))
          .setValue(excludeDraft)
          .onChange((value) => {
            excludeDraft = value
          })
      })
      .addButton((button) =>
        button
          .setButtonText('应用')
          .setCta()
          .onClick(() => {
            const patterns = parseFileExcludePatterns(excludeDraft)
            excludeDraft = patterns.join('\n')
            if (excludeInput) excludeInput.value = excludeDraft
            this.fileSettings.setFileExcludePatterns(patterns)
          }),
      )
      .addButton((button) =>
        button
          .setButtonText('恢复默认')
          .onClick(() => {
            excludeDraft = DEFAULT_FILE_EXCLUDE_PATTERNS.join('\n')
            if (excludeInput) excludeInput.value = excludeDraft
            this.fileSettings.setFileExcludePatterns(
              DEFAULT_FILE_EXCLUDE_PATTERNS,
            )
          }),
      )
    new SettingNotice(this.contentEl_)
      .setTitle('Vault 基础设置')
      .setMessage(
        '文件排除规则保存在 .cnote/settings.json，可随 Vault 在设备间共享。启动时会先读取该文件；规则会用于完整扫描和文件树更新。',
      )
  }

  private renderEditor(): void {
    this.addHeading('编辑', '设置新 Markdown 视图的默认显示方式。')
    new Setting(this.contentEl_)
      .setName('段落 Tab 缩进')
      .setDesc('普通段落按 Tab 插入空格；选中多行时整体缩进，Shift+Tab 减少行首缩进。关闭后恢复 Tab 焦点导航。列表保留原有缩进规则。')
      .addDropdown(dropdown => dropdown.addOption('4', '4 个空格（默认）').addOption('2', '2 个空格').addOption('0', '关闭')
        .setValue(String(this.editorSettings.getParagraphIndentSize()))
        .onChange(value => this.editorSettings.setParagraphIndentSize(value === '0' ? 0 : value === '2' ? 2 : 4)))
    new Setting(this.contentEl_)
      .setName('粘贴链接自动获取网站标题')
      .setDesc('默认开启。粘贴单个 HTTP/HTTPS 网址时尝试获取网页标题，转成 Markdown 链接。将访问该网址；跨域限制、离线或获取失败时保留原网址，不使用第三方代理。')
      .addToggle(toggle => toggle.setValue(this.editorSettings.isPasteLinkTitleEnabled())
        .onChange(enabled => this.editorSettings.setPasteLinkTitle(enabled)))
    new Setting(this.contentEl_)
      .setName('连续中文符号替换为英文')
      .setDesc('默认开启。连续输入两个相同中文符号时替换为一个英文符号，如 ，，→ ,、。。→ .、＄＄ / ￥￥→ $。双链快捷输入例外：【【→ [[、】】→ ]]，成对输入时光标保留在中间。支持引号、括号及常见全角标点。输入法确认后替换；不处理粘贴、已有内容或单个符号。')
      .addToggle(toggle => toggle.setValue(this.editorSettings.isChineseBracketConversionEnabled())
        .onChange(enabled => this.editorSettings.setChineseBracketConversion(enabled)))
    new Setting(this.contentEl_)
      .setName('双等号高亮')
      .setDesc('默认开启。==文字== 使用默认黄色高亮；在开头加入 🔴 🟠 🟡 🟢 🔵 🟣 可指定颜色，如 ==🔴重点==。关闭后保留原始标记，不修改文件；编辑与预览立即生效。')
      .addToggle(toggle => toggle.setValue(this.editorSettings.isTextHighlightEnabled())
        .onChange(enabled => this.editorSettings.setTextHighlight(enabled)))
    const dateSetting = new Setting(this.contentEl_)
      .setName('自动日期忽略文件夹')
      .setDesc('选择或输入相对 Vault 根目录的文件夹路径，支持自动补全，点击 ＋ 添加更多目录。包含子目录，区分大小写，不支持通配符。更改立即保存；空条目不生效。保存这些目录中的 Markdown 时，不自动添加或更新 created、updated、dated，已有字段保持原样。此设置独立于模板目录和文件排除规则。')
    const folderRows = document.createElement('div')
    folderRows.className = 'settings-date-folders'
    this.contentEl_.append(folderRows)
    const entries: Array<{ value: string; input: HTMLInputElement }> = []
    const saveFolders = () => this.editorSettings.setDateIgnoredFolders(entries.map(entry => entry.value))
    const addFolder = (value = '', focus = false) => {
      const row = new Setting(folderRows).setName('忽略目录')
      row.addPathInput(input => {
        const entry = { value, input: input.inputEl }
        entries.push(entry)
        input.setSource(this.editorSettings.getFolderSuggestionSource())
          .setPathKind('folder')
          .setPlaceholder('选择或输入文件夹')
          .setValue(value)
          .onChange(value => { entry.value = value; saveFolders() })
        input.inputEl.setAttribute('aria-label', '自动日期忽略目录')
        row.addButton(button => button.setButtonText('删除').onClick(() => {
          const index = entries.indexOf(entry)
          entries.splice(index, 1)
          row.clear()
          saveFolders()
          if (entries.length === 0) addFolder('', true)
          else entries[Math.min(index, entries.length - 1)].input.focus()
        }))
        if (focus) input.inputEl.focus()
      })
    }
    dateSetting.addButton(button => button.setButtonText('＋').onClick(() => addFolder('', true)))
    dateSetting.controlEl.querySelector('button')?.setAttribute('aria-label', '添加忽略目录')
    const folders = this.editorSettings.getDateIgnoredFolders()
    for (const folder of folders.length ? folders : ['']) addFolder(folder)
    new Setting(this.contentEl_)
      .setName('在文档底部显示正向和反向链接')
      .setDesc('新打开的 Markdown leaf 默认在正文后显示当前文章链接到的页面，以及链接到当前文章的页面。')
      .addToggle((toggle) =>
        toggle
          .setValue(this.editorSettings.isDefaultBacklinksAtBottomEnabled())
          .onChange((enabled) =>
            this.editorSettings.setDefaultBacklinksAtBottom(enabled),
          ),
      )
    new Setting(this.contentEl_)
      .setName('在文档底部显示相同标签文章')
      .setDesc('新打开的 Markdown leaf 默认在正文后显示具有相同标签的文章。')
      .addToggle((toggle) =>
        toggle
          .setValue(this.editorSettings.isDefaultSameTagFilesAtBottomEnabled())
          .onChange((enabled) =>
            this.editorSettings.setDefaultSameTagFilesAtBottom(enabled),
          ),
      )
    new SettingNotice(this.contentEl_)
      .setTitle('每个标签页可以单独覆盖')
      .setMessage(
        '这里的选项仅作为新 Markdown leaf 的默认值。可在标签页上右键，为当前 leaf 单独开启或关闭。',
      )
  }

  private renderPlugins(): void {
    this.addHeading('插件', '启用或禁用可选插件。')
    new SettingNotice(this.contentEl_)
      .setTitle('配置位置')
      .setMessage(
        '插件状态和插件配置保存在当前 Vault 的 .cnote 目录，更改会立即生效。',
      )
    new Setting(this.contentEl_).setName('动态插件').setDesc('从 .cnote/plugins 读取 manifest.json、main.js 和可选 styles.css。仅支持可信宿主代码，拥有应用级访问能力；权限声明不是安全沙箱。')
      .addButton(button => button.setButtonText('扫描插件目录').onClick(async () => {
        try { await this.manager.refreshExternal(); this.renderActiveSection() }
        catch (error) { new SettingNotice(this.contentEl_).setMessage(String(error)) }
      }))
    for (const error of this.manager.externalErrors) new SettingNotice(this.contentEl_).setMessage(error)
    for (const { manifest, enabled } of this.manager.list()) {
      new Setting(this.contentEl_)
        .setName(manifest.name)
        .setDesc(manifest.description)
        .addToggle((toggle) =>
          toggle.setValue(enabled).onChange(async (value) => {
            try {
              if (value) {
                if (this.manager.isExternal(manifest.id)) {
                  const details = JSON.stringify({ permissions: manifest.permissions, vaultPaths: manifest.vaultPaths, networkOrigins: manifest.networkOrigins, dependencies: manifest.dependencies }, null, 2)
                  if (!window.confirm(`信任并启用 ${manifest.name} ${manifest.version}？\n此插件在应用页面执行，可访问 Vault 和浏览器数据。下列声明不是沙箱限制。仅信任你了解的代码。\n${details}`)) return
                  await this.manager.approveExternal(manifest.id)
                }
                await this.manager.enable(manifest.id)
              }
              else await this.manager.disable(manifest.id)
            } catch (error) {
              new SettingNotice(this.contentEl_).setMessage(String(error))
            } finally { toggle.setValue(this.manager.isEnabled(manifest.id)) }
          }),
        )
      if (this.manager.isExternal(manifest.id)) new Setting(this.contentEl_).setName(`${manifest.name} · 本机授权`)
        .addButton(button => button.setButtonText('停用并撤销信任').onClick(async () => {
          try { await this.manager.revokeExternal(manifest.id); this.renderActiveSection() }
          catch (error) { new SettingNotice(this.contentEl_).setMessage(String(error)) }
        }))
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

function downloadTextFile(fileName: string, content: string): void {
  const url = URL.createObjectURL(
    new Blob([content], { type: 'application/json;charset=utf-8' }),
  )
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  URL.revokeObjectURL(url)
}

function sanitizeFileName(value: string): string {
  return value
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/[. ]+$/g, '')
    .slice(0, 80) || DEFAULT_THEME_EXTENSION_NAME
}

export function openSettingsModal(
  root: HTMLElement,
  manager: PluginManager,
  appearance: StorageLike,
  commands: CommandManager,
  registry: SettingsRegistry,
  appearanceSettings: AppearanceSettingsController,
  fileSettings: FileSettingsController,
  editorSettings: EditorSettingsController,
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
    appearanceSettings,
    fileSettings,
    editorSettings,
    () => {
      if (openSettingsModals.get(root) === modal)
        openSettingsModals.delete(root)
    },
  )
  openSettingsModals.set(root, modal)
  modal.open()
}
