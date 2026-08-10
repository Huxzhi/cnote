# 设置页面 API

设置页面采用与 Obsidian 相近的链式 API。插件通过 `PluginSettingTab` 注册分类，通过
`Setting`、`SettingNotice` 及各种输入组件声明页面；组件只负责 UI，配置仍由插件调用
`loadData()` / `saveData()` 读写。

## 注册设置分类

```ts
import {
  PluginSettingTab,
  Setting,
  SettingNotice,
} from '../settings/index.ts'

interface SampleSettings {
  enabled: boolean
  mode: 'safe' | 'fast'
  folder: string
}

class SampleSettingTab extends PluginSettingTab {
  private readonly sample: SamplePlugin

  constructor(app: SamplePlugin['app'], plugin: SamplePlugin) {
    super(app, plugin)
    this.sample = plugin
  }

  display(): void {
    this.containerEl.replaceChildren()
    const settings = this.sample.getSettings()

    new SettingNotice(this.containerEl)
      .setTitle('配置说明')
      .setMessage('设置保存在当前 Vault 的 .cnote/plugins 目录。')

    new Setting(this.containerEl)
      .setName('启用功能')
      .setDesc('关闭后保留配置，但不运行功能。')
      .addToggle((toggle) =>
        toggle.setValue(settings.enabled).onChange((enabled) =>
          this.sample.updateSettings({ enabled }),
        ),
      )

    new Setting(this.containerEl)
      .setName('运行模式')
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ safe: '安全', fast: '快速' })
          .setValue(settings.mode)
          .onChange((mode) =>
            this.sample.updateSettings({ mode: mode as SampleSettings['mode'] }),
          ),
      )

    new Setting(this.containerEl)
      .setName('文件夹')
      .addPathInput((pathInput) =>
        pathInput
          .setVaultIndex(this.app.vaultIndex)
          .setPathKind('folder')
          .setPlaceholder('Notes')
          .setValue(settings.folder)
          .onChange((folder) => this.sample.updateSettings({ folder })),
      )
  }
}

class SamplePlugin extends Plugin {
  private settings: SampleSettings = {
    enabled: true,
    mode: 'safe',
    folder: 'Notes',
  }

  async onload(): Promise<void> {
    this.settings = {
      ...this.settings,
      ...await this.loadData<Partial<SampleSettings>>(),
    }
    this.addSettingTab(new SampleSettingTab(this.app, this))
  }

  getSettings(): Readonly<SampleSettings> {
    return this.settings
  }

  async updateSettings(patch: Partial<SampleSettings>): Promise<void> {
    this.settings = { ...this.settings, ...patch }
    await this.saveData(this.settings)
  }
}
```

插件卸载时，`addSettingTab()` 注册的页面会自动移除。

## 可用组件

- `addToggle`：开关。
- `addDropdown`：下拉选项框。
- `addText`：单行输入框。
- `addPathInput`：从 `VaultIndex` 自动补全文件或文件夹路径的输入框。
- `addSearch`：搜索输入框。
- `addTextArea`：多行输入框。
- `addSlider`：数值滑块，可调用 `setLimits()` 和 `setDynamicTooltip()`。
- `addColorPicker`：颜色选择器。
- `addButton`：普通、强调或警告按钮。
- `SettingNotice`：设置页内不会自动消失的信息、警告或错误提示框。

所有输入组件都支持 `setDisabled()`、`setTooltip()`、`getValue()`、`setValue()` 和
`onChange()`（按钮使用 `onClick()`）。`Setting` 本身还支持 `setHeading()`、
`setClass()`、`setDisabled()` 和 `setTooltip()`。

路径输入框通常这样配置：

```ts
new Setting(this.containerEl)
  .setName('Markdown 文件')
  .addPathInput((pathInput) =>
    pathInput
      .setVaultIndex(this.app.vaultIndex)
      .setPathKind('file')
      .setExtensions(['md'])
      .setSuggestionLimit(30)
      .setValue(settings.path)
      .onChange((path) => this.sample.updateSettings({ path })),
  )
```

`setPathKind()` 接受 `file`、`folder` 或 `any`。用户仍然可以输入尚未创建的路径，
自动补全只负责提供当前索引中已有的候选项。

异步保存可以直接从回调返回 Promise。输入值需要校验时，建议插件捕获错误并通过
`Notice` 告知用户；不要先覆盖内存中的有效配置再进行校验。
