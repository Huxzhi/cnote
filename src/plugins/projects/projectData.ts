import type {
  ProjectFilter,
  ProjectSort,
  ProjectStatusFilter,
} from './projectQuery.ts'

export const DEFAULT_PROJECT_ROOTS = ['200-Projects'] as const

export interface ProjectPluginData {
  version: 1
  roots: string[]
  filter: ProjectFilter
}

export const DEFAULT_PROJECT_PLUGIN_DATA: ProjectPluginData = {
  version: 1,
  roots: [...DEFAULT_PROJECT_ROOTS],
  filter: {
    status: 'active',
    query: '',
    tags: [],
    area: '',
    sort: 'due',
  },
}

export function parseProjectPluginData(value: unknown): ProjectPluginData {
  if (!isRecord(value) || value.version !== 1)
    return cloneProjectPluginData(DEFAULT_PROJECT_PLUGIN_DATA)
  const roots = Array.isArray(value.roots)
    ? normalizeProjectRoots(value.roots.filter(
      (root): root is string => typeof root === 'string',
    ))
    : [...DEFAULT_PROJECT_ROOTS]
  return {
    version: 1,
    roots,
    filter: parseFilter(value.filter),
  }
}

export function cloneProjectPluginData(
  data: ProjectPluginData,
): ProjectPluginData {
  return {
    version: 1,
    roots: [...data.roots],
    filter: { ...data.filter, tags: [...data.filter.tags] },
  }
}

export function parseProjectRoots(value: string): string[] {
  return normalizeProjectRoots(value.split(/[，,\n]+/))
}

export function normalizeProjectRoots(roots: readonly string[]): string[] {
  return [...new Set(
    roots
      .map((root) => root.trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, ''))
      .filter((root) => root && root !== '.cnote' && !root.startsWith('.cnote/')),
  )].slice(0, 20)
}

function parseFilter(value: unknown): ProjectFilter {
  if (!isRecord(value)) return { ...DEFAULT_PROJECT_PLUGIN_DATA.filter, tags: [] }
  return {
    status: isStatusFilter(value.status) ? value.status : 'active',
    query: text(value.query),
    tags: Array.isArray(value.tags)
      ? value.tags
          .filter((tag): tag is string => typeof tag === 'string')
          .map((tag) => tag.trim().replace(/^#/, ''))
          .filter(Boolean)
          .slice(0, 20)
      : [],
    area: text(value.area),
    sort: isSort(value.sort) ? value.sort : 'due',
  }
}

function isStatusFilter(value: unknown): value is ProjectStatusFilter {
  return value === 'active' || value === 'planning' || value === 'on-hold' ||
    value === 'completed' || value === 'archived' || value === 'candidate' ||
    value === 'all'
}

function isSort(value: unknown): value is ProjectSort {
  return value === 'due' || value === 'due-desc' || value === 'progress' ||
    value === 'modified' || value === 'name'
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.slice(0, 500) : ''
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
