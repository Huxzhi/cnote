import { Briefcase } from 'lucide'
import { PluginSettingTab, Setting } from '../../settings/index.ts'
import { Plugin } from '../plugins.ts'
import {
  cloneProjectPluginData,
  type ProjectPluginData,
  parseProjectPluginData,
  parseProjectRoots,
} from './projectData.ts'
import {
  collectProjects,
  type ProjectCollection,
  type ProjectFilter,
} from './projectQuery.ts'
import { ProjectView } from './projectView.ts'

export type ProjectPluginChange = 'filter' | 'settings'

export interface ProjectPluginApi {
  getData(): ProjectPluginData
  getCollection(): ProjectCollection
  updateFilter(filter: ProjectFilter): void
  updateRoots(value: string): void
  onChange(callback: (change: ProjectPluginChange) => void): () => void
}

export class ProjectPlugin extends Plugin {
  static manifest = {
    id: 'projects',
    name: '项目',
    description: '从项目说明文件与一级目录候选中汇总项目、任务、状态和进度。',
  }

  private data!: ProjectPluginData
  private readonly listeners = new Set<
    (change: ProjectPluginChange) => void
  >()
  private persistRequested = false
  private persistPromise: Promise<void> | null = null

  async onload(): Promise<void> {
    this.data = parseProjectPluginData(await this.loadData<unknown>())
    this.registerApi<ProjectPluginApi>({
      getData: () => cloneProjectPluginData(this.data),
      getCollection: () => this.getCollection(),
      updateFilter: (filter) => this.updateFilter(filter),
      updateRoots: (value) => this.updateRoots(value),
      onChange: (callback) => {
        this.listeners.add(callback)
        return () => this.listeners.delete(callback)
      },
    })
    this.registerView('projects', (leaf) => new ProjectView(leaf), Briefcase)
    this.addRibbonIcon({
      id: 'projects',
      title: '项目',
      icon: Briefcase,
      onClick: () => this.app.openViewTab('projects', '项目'),
    })
    this.addCommand({
      id: 'open',
      name: '打开项目',
      callback: () => this.app.openViewTab('projects', '项目'),
    })
    this.addSettingTab(new ProjectSettingTab(this.app, this))
  }

  onunload(): void {
    this.listeners.clear()
  }

  getData(): ProjectPluginData {
    return cloneProjectPluginData(this.data)
  }

  updateRoots(value: string): void {
    const roots = parseProjectRoots(value)
    if (
      roots.length === this.data.roots.length &&
      roots.every((root, index) => root === this.data.roots[index])
    ) return
    this.data.roots = roots
    this.changed('settings')
  }

  private getCollection(): ProjectCollection {
    const metadata = this.app.metadataCache
    return collectProjects({
      roots: this.data.roots,
      folders: this.app.vault.getFolders().map((folder) => ({
        path: folder.path,
        name: folder.name,
      })),
      entries: this.app.vault.getAllLoadedFiles().map((entry) => ({
        path: entry.path,
        mtime: entry.stat.mtime,
      })),
      files: metadata.values(),
      resolveLink: (target) => {
        const resolved = metadata.resolveLink(target)
        return resolved.kind === 'resolved' ? resolved.path : null
      },
    })
  }

  private updateFilter(filter: ProjectFilter): void {
    this.data.filter = { ...filter, tags: [...filter.tags] }
    this.changed('filter')
  }

  private changed(change: ProjectPluginChange): void {
    for (const listener of [...this.listeners]) listener(change)
    void this.persist()
  }

  private persist(): Promise<void> {
    this.persistRequested = true
    if (this.persistPromise) return this.persistPromise
    const pending = (async () => {
      do {
        this.persistRequested = false
        await this.saveData(cloneProjectPluginData(this.data))
      } while (this.persistRequested)
    })().finally(() => {
      if (this.persistPromise === pending) this.persistPromise = null
    })
    this.persistPromise = pending
    return pending
  }
}

class ProjectSettingTab extends PluginSettingTab {
  private readonly projects: ProjectPlugin

  constructor(app: ProjectPlugin['app'], plugin: ProjectPlugin) {
    super(app, plugin)
    this.projects = plugin
  }

  display(): void {
    this.containerEl.replaceChildren()
    new Setting(this.containerEl)
      .setName('项目根目录')
      .setDesc(
        '每行一个相对于 Vault 的目录。其一级子文件夹会成为项目候选；项目说明文件可使用同名 Markdown、README.md，或声明 type: project。',
      )
      .addTextArea((text) =>
        text
          .setPlaceholder('200-Projects')
          .setValue(this.projects.getData().roots.join('\n'))
          .onChange((value) => this.projects.updateRoots(value)),
      )
  }
}
