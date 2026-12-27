import { ListTodo } from 'lucide'
import { Plugin } from '../plugins.ts'
import {
  cloneTaskPluginData,
  type TaskFilterPreset,
  type TaskPluginData,
  parseTaskPluginData,
} from './taskData.ts'
import type { TaskFilter } from './taskQuery.ts'
import { TaskView } from './taskView.ts'

export type TaskPluginChange = 'selection' | 'filter' | 'presets'

export interface TaskPluginApi {
  getData(): TaskPluginData
  selectPreset(id: string): void
  updatePreset(id: string, filter: TaskFilter): void
  createPreset(name: string): string
  renamePreset(id: string, name: string): void
  deletePreset(id: string): void
  onChange(callback: (change: TaskPluginChange) => void): () => void
}

export class TaskPlugin extends Plugin {
  static manifest = {
    version: '1.0.0', apiVersion: 1, execution: 'host',
    permissions: ["metadata.read","vault.read","ui.views","ui.commands","vault.write"],
    vaultPaths: ['**'],

    id: 'tasks',
    name: '任务汇总',
    description: '汇总 MetadataCache 中的任务，并保存可切换的过滤方案。',
  }

  private data!: TaskPluginData
  private readonly listeners = new Set<(change: TaskPluginChange) => void>()
  private persistRequested = false
  private persistPromise: Promise<void> | null = null

  async onload(): Promise<void> {
    this.data = parseTaskPluginData(await this.loadData<unknown>())
    const api: TaskPluginApi = {
      getData: () => cloneTaskPluginData(this.data),
      selectPreset: (id) => this.selectPreset(id),
      updatePreset: (id, filter) => this.updatePreset(id, filter),
      createPreset: (name) => this.createPreset(name),
      renamePreset: (id, name) => this.renamePreset(id, name),
      deletePreset: (id) => this.deletePreset(id),
      onChange: (callback) => {
        this.listeners.add(callback)
        return () => this.listeners.delete(callback)
      },
    }
    this.registerApi(api)
    this.registerView('tasks', (leaf) => new TaskView(leaf), ListTodo)
    this.addRibbonIcon({
      id: 'tasks',
      title: '任务汇总',
      icon: ListTodo,
      onClick: () => this.app.workspace.openView('tasks', '任务汇总'),
    })
    this.addCommand({
      id: 'open',
      name: '打开任务汇总',
      callback: () => { this.app.workspace.openView('tasks', '任务汇总') },
    })
  }

  onunload(): void {
    this.listeners.clear()
  }

  private selectPreset(id: string): void {
    if (id === this.data.activePresetId) return
    if (!this.data.presets.some((preset) => preset.id === id)) return
    this.data.activePresetId = id
    this.changed('selection')
  }

  private updatePreset(id: string, filter: TaskFilter): void {
    const preset = this.data.presets.find((candidate) => candidate.id === id)
    if (!preset) return
    preset.filter = {
      ...filter,
      tags: [...filter.tags],
      properties: filter.properties.map((property) => ({ ...property })),
    }
    this.changed('filter')
  }

  private createPreset(name: string): string {
    const current = this.activePreset()
    const id = crypto.randomUUID()
    const preset: TaskFilterPreset = {
      id,
      name: uniquePresetName(name.trim() || '新过滤', this.data.presets),
      filter: {
        ...current.filter,
        tags: [...current.filter.tags],
        properties: current.filter.properties.map((property) => ({ ...property })),
      },
    }
    this.data.presets.push(preset)
    this.data.activePresetId = id
    this.changed('presets')
    return id
  }

  private renamePreset(id: string, name: string): void {
    const preset = this.data.presets.find((candidate) => candidate.id === id)
    const trimmed = name.trim()
    if (!preset || !trimmed || preset.name === trimmed) return
    preset.name = uniquePresetName(trimmed, this.data.presets, id)
    this.changed('presets')
  }

  private deletePreset(id: string): void {
    if (this.data.presets.length <= 1) return
    const index = this.data.presets.findIndex((preset) => preset.id === id)
    if (index < 0) return
    this.data.presets.splice(index, 1)
    if (this.data.activePresetId === id)
      this.data.activePresetId = this.data.presets[Math.min(index, this.data.presets.length - 1)].id
    this.changed('presets')
  }

  private activePreset(): TaskFilterPreset {
    return this.data.presets.find(
      (preset) => preset.id === this.data.activePresetId,
    ) ?? this.data.presets[0]
  }

  private changed(change: TaskPluginChange): void {
    for (const listener of [...this.listeners]) listener(change)
    void this.persist()
  }

  private persist(): Promise<void> {
    this.persistRequested = true
    if (this.persistPromise) return this.persistPromise
    const pending = (async () => {
      do {
        this.persistRequested = false
        await this.saveData(cloneTaskPluginData(this.data))
      } while (this.persistRequested)
    })().finally(() => {
      if (this.persistPromise === pending) this.persistPromise = null
    })
    this.persistPromise = pending
    return pending
  }
}

function uniquePresetName(
  preferred: string,
  presets: readonly TaskFilterPreset[],
  exceptId?: string,
): string {
  const used = new Set(
    presets
      .filter((preset) => preset.id !== exceptId)
      .map((preset) => preset.name.toLocaleLowerCase()),
  )
  if (!used.has(preferred.toLocaleLowerCase())) return preferred
  let suffix = 2
  while (used.has(`${preferred} ${suffix}`.toLocaleLowerCase())) suffix++
  return `${preferred} ${suffix}`
}
