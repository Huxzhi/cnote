import { ViewPlugin } from '@codemirror/view'
import { Notice } from '../../components/Notice.ts'
import { Setting } from '../../settings/controls.ts'
import { PluginSettingTab } from '../../settings/registry.ts'
import { Plugin } from '../plugins.ts'
import { runToolbarAction } from './editingToolbarCommands.ts'
import { groupNames, groups, normalizeToolbarData, type EditingToolbarData } from './editingToolbarData.ts'
import { EditingToolbarView } from './editingToolbarView.ts'

export class EditingToolbarPlugin extends Plugin {
  static readonly manifest = {
    id: 'editing-toolbar',
    name: '编辑工具栏',
    description: '在 Markdown 编辑视图上方提供常用格式化、标题、列表、插入与撤销重做工具栏。',
    defaultEnabled: true,
    dependencies: { 'markdown-editor': '^1.0.0' },
  }

  private readonly toolbars = new Set<EditingToolbarView>()
  private pending = Promise.resolve()
  data = normalizeToolbarData(null)

  async onload(): Promise<void> {
    this.registerEditorExtension('toolbar', context => {
      if (context.scope !== 'main' || context.previewOnly) return []
      return ViewPlugin.define(view => {
        const toolbar = new EditingToolbarView(view, context.leaf, () => this.toolbars.delete(toolbar))
        this.toolbars.add(toolbar)
        toolbar.configure(this.data)
        return toolbar
      })
    }, { scope: 'main', order: 40 })

    this.addSettingTab(new ToolbarSettings(this))
    const commands = {
      'toggle-toolbar': '显示或隐藏编辑工具栏',
      strikethrough: '删除线',
      highlight: '高亮',
      'inline-code': '行内代码',
      'clear-formatting': '清除格式',
    }
    for (const id of Object.keys(commands) as (keyof typeof commands)[]) {
      this.addCommand({
        id, name: commands[id],
        checkCallback: checking => {
          const leaf = this.app.workspace.activeLeaf
          const toolbar = [...this.toolbars].find(item => item.leaf === leaf)
          if (!leaf || !toolbar || toolbar.view.state.readOnly || toolbar.view.dom.closest('[inert]')) return false
          if (!checking) {
            if (id === 'toggle-toolbar') this.update({ visible: !this.data.visible })
            else runToolbarAction(toolbar.view, id)
          }
          return true
        },
      })
    }

    const initial = this.data
    const saved = await this.loadData()
    if (!this.signal.aborted && this.data === initial) this.apply(normalizeToolbarData(saved))
  }

  private apply(data: EditingToolbarData): void {
    this.data = data
    for (const toolbar of this.toolbars) toolbar.configure(data)
  }

  update(patch: Partial<EditingToolbarData>): Promise<void> {
    const data = normalizeToolbarData({ ...this.data, ...patch })
    this.apply(data)
    this.pending = this.pending.then(() => this.saveData(data)).catch(error => {
      if (!this.signal.aborted) new Notice('保存编辑工具栏设置失败：' + String(error))
    })
    return this.pending
  }
}

class ToolbarSettings extends PluginSettingTab {
  private readonly toolbar: EditingToolbarPlugin

  constructor(plugin: EditingToolbarPlugin) {
    super(plugin.app, plugin)
    this.toolbar = plugin
  }

  display(): void {
    const root = this.containerEl
    const plugin = this.toolbar
    root.replaceChildren()
    new Setting(root).setName('显示编辑工具栏').addToggle(toggle => {
      toggle.toggleEl.setAttribute('aria-label', '显示编辑工具栏')
      toggle.setValue(plugin.data.visible).onChange(visible => plugin.update({ visible }))
    })
    new Setting(root).setName('显示位置').addDropdown(dropdown => {
      dropdown.selectEl.setAttribute('aria-label', '显示位置')
      dropdown.addOptions({ top: '顶部固定工具栏', following: '跟随选区浮动工具栏' })
        .setValue(plugin.data.position)
        .onChange(position => plugin.update({ position: position === 'following' ? 'following' : 'top' }))
    })
    new Setting(root).setName('窄窗布局').setDesc('仅适用于顶部固定工具栏。').addDropdown(dropdown => {
      dropdown.selectEl.setAttribute('aria-label', '窄窗布局')
      dropdown.addOptions({ overflow: '自动折叠到“更多”菜单', wrap: '自动换行显示' })
        .setValue(plugin.data.overflowMode)
        .onChange(mode => plugin.update({ overflowMode: mode === 'wrap' ? 'wrap' : 'overflow' }))
    })
    new Setting(root).setName('工具分组').setHeading()
    for (const group of groups) {
      new Setting(root).setName(groupNames[group]).addToggle(toggle => {
        toggle.toggleEl.setAttribute('aria-label', groupNames[group])
        toggle.setValue(!plugin.data.hiddenGroups.includes(group)).onChange(show => {
          const hidden = plugin.data.hiddenGroups
          plugin.update({ hiddenGroups: show ? hidden.filter(id => id !== group) : [...hidden, group] })
        })
      })
    }
    new Setting(root).setName('重置工具栏设置').addButton(button => {
      button.setButtonText('恢复默认').onClick(() => {
        plugin.update(normalizeToolbarData(null))
        this.display()
      })
    })
  }
}
