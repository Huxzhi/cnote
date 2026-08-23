import { FolderOpen } from 'lucide'
import { PluginSettingTab, Setting } from '../../settings/index.ts'
import { dirname } from '../../vault/adapters/VaultAdapter.ts'
import { Plugin } from '../plugins.ts'
import {
  DEFAULT_RESOURCE_FOLDER_NAMES,
  normalizeResourceFolderNames,
  parseResourceFolderNames,
} from './folderOverview.ts'
import { FolderOverviewModal } from './folderOverviewModal.ts'

export interface FolderOverviewSettings {
  resourceFolderNames: string[]
}

export interface FolderOverviewApi {
  openFolder(path: string): void
  openCurrentFolder(): void
  getSettings(): Readonly<FolderOverviewSettings>
}

export class FolderOverviewPlugin extends Plugin {
  static manifest = {
    id: 'folder-overview',
    name: '文件夹总览',
    description: '分析目录结构、重要内容和资源归档，并预览目录说明文件。',
  }

  private resourceFolderNames = [...DEFAULT_RESOURCE_FOLDER_NAMES]
  private activeModal: FolderOverviewModal | null = null

  async onload(): Promise<void> {
    const data = await this.loadData<Partial<FolderOverviewSettings>>()
    if (Array.isArray(data?.resourceFolderNames)) {
      this.resourceFolderNames = normalizeResourceFolderNames(
        data.resourceFolderNames.filter(
          (name): name is string => typeof name === 'string',
        ),
      )
    }

    this.registerApi<FolderOverviewApi>({
      openFolder: (path) => this.openFolder(path),
      openCurrentFolder: () => this.openCurrentFolder(),
      getSettings: () => this.getSettings(),
    })
    this.addSettingTab(new FolderOverviewSettingTab(this.app, this))
    this.addRibbonIcon({
      id: 'folder-overview',
      title: '打开当前文件夹总览',
      icon: FolderOpen,
      onClick: () => this.openCurrentFolder(),
    })
    this.addCommand({
      id: 'open-current-folder',
      name: '打开当前文件夹总览',
      callback: () => this.openCurrentFolder(),
    })
    this.register(
      this.app.workspace.on('file-menu', (menu, entry) => {
        if (entry.kind !== 'folder') return
        menu
          .addSeparator()
          .addItem((item) =>
            item
              .setTitle('打开文件夹总览')
              .setIcon(FolderOpen)
              .onClick(() => this.openFolder(entry.path)),
          )
      }),
    )
    this.register(() => {
      this.activeModal?.close()
      this.activeModal = null
    })
  }

  getSettings(): Readonly<FolderOverviewSettings> {
    return { resourceFolderNames: [...this.resourceFolderNames] }
  }

  async updateResourceFolderNames(value: string): Promise<void> {
    this.resourceFolderNames = parseResourceFolderNames(value)
    await this.saveData(this.getSettings())
  }

  openFolder(path: string): void {
    this.activeModal?.close()
    const modal = new FolderOverviewModal(
      document.body,
      this.app,
      path,
      this.resourceFolderNames,
    )
    this.activeModal = modal
    modal.open()
  }

  openCurrentFolder(): void {
    const data = this.app.workspace.activeLeaf?.getViewData()
    const path = isRecord(data) && typeof data.path === 'string'
      ? data.path
      : ''
    this.openFolder(path ? dirname(path) : '')
  }
}

class FolderOverviewSettingTab extends PluginSettingTab {
  private readonly overview: FolderOverviewPlugin

  constructor(app: FolderOverviewPlugin['app'], plugin: FolderOverviewPlugin) {
    super(app, plugin)
    this.overview = plugin
  }

  display(): void {
    this.containerEl.replaceChildren()
    const names = this.overview.getSettings().resourceFolderNames
    new Setting(this.containerEl)
      .setName('资源与归档目录名称')
      .setDesc(
        '这些目录及其后代只计入资源摘要，不进入重要路径列表。按完整目录名匹配，不区分大小写；可用逗号或换行分隔。',
      )
      .addTextArea((text) =>
        text
          .setPlaceholder(DEFAULT_RESOURCE_FOLDER_NAMES.join('\n'))
          .setValue(names.join('\n'))
          .onChange((value) =>
            this.overview.updateResourceFolderNames(value),
          ),
      )
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
