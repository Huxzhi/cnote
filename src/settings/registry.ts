import type { App } from '../App.ts'
import { Events } from '../events.ts'
import type { Plugin } from '../plugins/plugins.ts'

export abstract class SettingTab {
  abstract readonly id: string
  abstract readonly name: string
  readonly containerEl: HTMLElement

  constructor() {
    this.containerEl = document.createElement('div')
    this.containerEl.className = 'settings-tab'
  }

  abstract display(): void
  hide(): void {}
}

export abstract class PluginSettingTab extends SettingTab {
  readonly app: App
  readonly plugin: Plugin
  readonly id: string
  readonly name: string

  constructor(app: App, plugin: Plugin) {
    super()
    this.app = app
    this.plugin = plugin
    this.id = plugin.manifest.id
    this.name = plugin.manifest.name
  }
}

export class SettingsRegistry extends Events<{ change: () => void }> {
  private readonly tabs = new Map<string, SettingTab>()

  addSettingTab(tab: SettingTab): () => void {
    if (this.tabs.has(tab.id))
      throw new Error(`Setting tab "${tab.id}" already registered`)
    this.tabs.set(tab.id, tab)
    this.trigger('change')
    return () => {
      if (this.tabs.get(tab.id) !== tab) return
      this.tabs.delete(tab.id)
      this.trigger('change')
    }
  }

  listSettingTabs(): readonly SettingTab[] {
    return [...this.tabs.values()]
  }

  dispose(): void {
    this.tabs.clear()
  }
}
