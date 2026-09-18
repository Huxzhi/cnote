import type {
  TaskCompletionFilter,
  TaskFilter,
  TaskPropertyFilter,
  TaskSort,
} from './taskQuery.ts'

export interface TaskFilterPreset {
  id: string
  name: string
  filter: TaskFilter
}

export interface TaskPluginData {
  version: 1
  activePresetId: string
  presets: TaskFilterPreset[]
}

export const DEFAULT_TASK_PLUGIN_DATA: TaskPluginData = {
  version: 1,
  activePresetId: 'open',
  presets: [
    { id: 'open', name: '未完成', filter: defaultTaskFilter('open') },
    { id: 'all', name: '全部', filter: defaultTaskFilter('all') },
    {
      id: 'completed',
      name: '已完成',
      filter: defaultTaskFilter('completed'),
    },
  ],
}

export function defaultTaskFilter(
  completion: TaskCompletionFilter = 'open',
): TaskFilter {
  return {
    completion,
    query: '',
    path: '',
    tags: [],
    properties: [],
    sort: 'due',
  }
}

export function parseTaskPluginData(value: unknown): TaskPluginData {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.presets))
    return cloneTaskPluginData(DEFAULT_TASK_PLUGIN_DATA)
  const presets = value.presets
    .slice(0, 50)
    .map(parsePreset)
    .filter((preset): preset is TaskFilterPreset => preset !== null)
  if (presets.length === 0) return cloneTaskPluginData(DEFAULT_TASK_PLUGIN_DATA)
  const activePresetId = typeof value.activePresetId === 'string' &&
      presets.some((preset) => preset.id === value.activePresetId)
    ? value.activePresetId
    : presets[0].id
  return { version: 1, activePresetId, presets }
}

export function cloneTaskPluginData(data: TaskPluginData): TaskPluginData {
  return {
    version: 1,
    activePresetId: data.activePresetId,
    presets: data.presets.map((preset) => ({
      id: preset.id,
      name: preset.name,
      filter: {
        ...preset.filter,
        tags: [...preset.filter.tags],
        properties: preset.filter.properties.map((property) => ({ ...property })),
      },
    })),
  }
}

function parsePreset(value: unknown): TaskFilterPreset | null {
  if (!isRecord(value) || typeof value.id !== 'string' || !value.id) return null
  const name = typeof value.name === 'string' && value.name.trim()
    ? value.name.trim().slice(0, 80)
    : '未命名过滤'
  return {
    id: value.id,
    name,
    filter: parseFilter(value.filter),
  }
}

function parseFilter(value: unknown): TaskFilter {
  if (!isRecord(value)) return defaultTaskFilter()
  return {
    completion: isCompletion(value.completion) ? value.completion : 'open',
    query: stringValue(value.query),
    path: stringValue(value.path),
    tags: Array.isArray(value.tags)
      ? value.tags.filter((tag): tag is string => typeof tag === 'string').slice(0, 20)
      : [],
    properties: Array.isArray(value.properties)
      ? value.properties
          .slice(0, 20)
          .map(parseProperty)
          .filter((property): property is TaskPropertyFilter => property !== null)
      : [],
    sort: isSort(value.sort) ? value.sort : 'due',
  }
}

function parseProperty(value: unknown): TaskPropertyFilter | null {
  if (!isRecord(value)) return null
  return {
    key: stringValue(value.key),
    value: stringValue(value.value),
  }
}

function isCompletion(value: unknown): value is TaskCompletionFilter {
  return value === 'open' || value === 'completed' || value === 'all' ||
    value === 'cancelled' || value === 'deferred' || value === 'migrated' || value === 'in-progress'
}

function isSort(value: unknown): value is TaskSort {
  return value === 'due' || value === 'due-desc' ||
    value === 'completion' || value === 'completion-desc' || value === 'path'
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value.slice(0, 500) : ''
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
