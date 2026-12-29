export const groupNames = {
  history: '历史',
  inline: '行内格式',
  blocks: '段落与块',
  lists: '列表与缩进',
  insert: '插入',
}
export type ToolbarGroup = keyof typeof groupNames
export const groups = Object.keys(groupNames) as ToolbarGroup[]

export interface EditingToolbarData {
  visible: boolean
  position: 'top' | 'following'
  overflowMode: 'overflow' | 'wrap'
  hiddenGroups: ToolbarGroup[]
}

export function normalizeToolbarData(value: unknown): EditingToolbarData {
  const data = (value ?? {}) as Partial<EditingToolbarData>
  return {
    visible: data.visible !== false,
    position: data.position === 'following' ? 'following' : 'top',
    overflowMode: data.overflowMode === 'wrap' ? 'wrap' : 'overflow',
    hiddenGroups: groups.filter(id => Array.isArray(data.hiddenGroups) && data.hiddenGroups.includes(id)),
  }
}
