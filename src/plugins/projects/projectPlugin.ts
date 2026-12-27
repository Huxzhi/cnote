import { Briefcase } from 'lucide'
import { Notice } from '../../components/Notice.ts'
import { PluginSettingTab, Setting } from '../../settings/index.ts'
import { Plugin } from '../plugins.ts'
import {
  cloneProjectPluginData,
  type ProjectPluginData,
  isDistinctProjectStatusValue,
  parseProjectPluginData,
  parseProjectRoots,
} from './projectData.ts'
import {
  collectProjects,
  type ProjectCollection,
  type ProjectFilter,
  type ProjectStatus,
} from './projectQuery.ts'
import { ProjectView } from './projectView.ts'
import {
  joinExternalVaultPath,
  openVsCodePath,
  readExternalVaultRoot,
  writeExternalVaultRoot,
} from './projectExternalOpen.ts'

export type ProjectPluginChange = 'device-settings' | 'filter' | 'settings'

export interface ProjectPluginApi {
  getData(): ProjectPluginData
  getCollection(): ProjectCollection
  updateFilter(filter: ProjectFilter): void
  updateRoots(value: string): void
  updateStatusKey(value: string): boolean
  updateStatusValue(status: ProjectStatus, value: string): boolean
  getExternalVaultRoot(): string
  updateExternalVaultRoot(value: string): boolean
  openFolderInVsCode(path: string): boolean
  onChange(callback: (change: ProjectPluginChange) => void): () => void
}

export class ProjectPlugin extends Plugin {
  static manifest = {
    version: '1.0.0', apiVersion: 1, execution: 'host',
    permissions: ["metadata.read","vault.read","ui.views","ui.commands","vault.write"],
    vaultPaths: ['**'],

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
      updateStatusKey: (value) => this.updateStatusKey(value),
      updateStatusValue: (status, value) => this.updateStatusValue(status, value),
      getExternalVaultRoot: () => this.getExternalVaultRoot(),
      updateExternalVaultRoot: (value) => this.updateExternalVaultRoot(value),
      openFolderInVsCode: (path) => this.openFolderInVsCode(path),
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
      onClick: () => this.app.workspace.openView('projects', '项目'),
    })
    this.addCommand({
      id: 'open',
      name: '打开项目',
      callback: () => { this.app.workspace.openView('projects', '项目') },
    })
    this.addSettingTab(new ProjectSettingTab(this.app, this))
  }

  onunload(): void {
    this.listeners.clear()
  }

  getData(): ProjectPluginData {
    return cloneProjectPluginData(this.data)
  }

  getExternalVaultRoot(): string {
    return readExternalVaultRoot(this.app.vault.cacheKey)
  }

  updateExternalVaultRoot(value: string): boolean {
    if (!writeExternalVaultRoot(this.app.vault.cacheKey, value)) return false
    this.notify('device-settings')
    return true
  }

  openFolderInVsCode(path: string): boolean {
    const root = this.getExternalVaultRoot()
    if (!root) {
      new Notice('请先在设置 → 项目中配置本机 Vault 绝对路径')
      return false
    }
    const absolutePath = joinExternalVaultPath(root, path)
    if (!absolutePath || !openVsCodePath(absolutePath)) {
      new Notice('无法生成这个项目的 VS Code 路径')
      return false
    }
    return true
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

  updateStatusKey(value: string): boolean {
    const key = value.trim().slice(0, 100)
    if (!key) return false
    if (key === this.data.status.key) return true
    this.data.status.key = key
    this.changed('settings')
    return true
  }

  updateStatusValue(status: ProjectStatus, value: string): boolean {
    const next = value.trim().slice(0, 100)
    if (!isDistinctProjectStatusValue(this.data.status, status, next)) return false
    if (next === this.data.status.values[status]) return true
    this.data.status.values[status] = next
    this.changed('settings')
    return true
  }

  private getCollection(): ProjectCollection {
    const metadata = this.app.metadataCache
    if (!metadata.initialized) return { projects: [], unassignedTasks: [] }
    return collectProjects({
      roots: this.data.roots,
      status: this.data.status,
      folders: this.app.vault.getFolders().map((folder) => ({
        path: folder.path,
        name: folder.name,
      })),
      entries: this.app.vault.getAllLoadedFiles().map((entry) => ({
        path: entry.path,
        mtime: entry.stat.mtime,
        kind: entry.kind,
      })),
      files: metadata.values(),
      resolveLink: (target, sourcePath) => {
        const resolved = metadata.resolveLink(target, sourcePath)
        return resolved.kind === 'resolved' ? resolved.path : null
      },
    })
  }

  private updateFilter(filter: ProjectFilter): void {
    this.data.filter = { ...filter, tags: [...filter.tags] }
    this.changed('filter')
  }

  private changed(change: ProjectPluginChange): void {
    this.notify(change)
    void this.persist()
  }

  private notify(change: ProjectPluginChange): void {
    for (const listener of [...this.listeners]) listener(change)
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
    const data = this.projects.getData()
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
    new Setting(this.containerEl)
      .setName('本机 Vault 绝对路径')
      .setDesc(
        '仅保存在当前浏览器和当前 Vault，用于从项目页唤起 VS Code，不写入 .cnote。OPFS 通常没有对应的系统目录。',
      )
      .addText((text) => {
        text
          .setPlaceholder('C:\\Users\\name\\Notes')
          .setValue(this.projects.getExternalVaultRoot())
        text.inputEl.addEventListener('change', () => {
          if (!this.projects.updateExternalVaultRoot(text.getValue())) {
            text.setValue(this.projects.getExternalVaultRoot())
            new Notice('请输入 Windows、UNC 或 POSIX 绝对路径；留空可清除配置')
          }
        })
      })
    new Setting(this.containerEl)
      .setName('项目状态属性')
      .setDesc('项目说明文件 frontmatter 中用于保存状态的 key。默认是 status。')
      .addText((text) => {
        text
          .setPlaceholder('status')
          .setValue(data.status.key)
        text.inputEl.addEventListener('change', () => {
          if (!this.projects.updateStatusKey(text.getValue())) {
            text.setValue(this.projects.getData().status.key)
            new Notice('项目状态属性名不能为空')
          }
        })
      })

    const labels: ReadonlyArray<readonly [ProjectStatus, string]> = [
      ['active', '进行中'],
      ['planning', '计划中'],
      ['on-hold', '暂停'],
      ['completed', '已完成'],
      ['archived', '已归档'],
    ]
    for (const [status, label] of labels) {
      new Setting(this.containerEl)
        .setName(`${label}的值`)
        .setDesc(`读取到这个值时，内部识别为 ${status}。五个值不能重复。`)
        .addText((text) => {
          text
            .setPlaceholder(status)
            .setValue(data.status.values[status])
          text.inputEl.addEventListener('change', () => {
            if (!this.projects.updateStatusValue(status, text.getValue())) {
              text.setValue(this.projects.getData().status.values[status])
              new Notice('项目状态值不能为空，并且不能和其他状态值重复')
            }
          })
        })
    }
  }
}
