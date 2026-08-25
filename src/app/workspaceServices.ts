import { Download } from 'lucide'
import type { App } from '../App.ts'
import { CommandManager } from '../commands.ts'
import { EditableFileView } from '../components/FileView.ts'
import { FileManager } from '../fileManager.ts'
import type { MetadataCache } from '../metadata/metadataCache.ts'
import { SettingsRegistry } from '../settings/index.ts'
import type { Workspace } from '../workspace/workspace.ts'

export interface AppWorkspaceServices {
  fileManager: FileManager
  commands: CommandManager
  settings: SettingsRegistry
  dispose: () => void
}

/** Creates Workspace-scoped services and registers App-level core actions. */
export function createAppWorkspaceServices(
  app: App,
  workspace: Workspace,
  metadataCache: MetadataCache,
): AppWorkspaceServices {
  workspace.attachApp(app)
  const fileManager = new FileManager(workspace)
  const commands = new CommandManager()
  const settings = new SettingsRegistry()

  workspace.addRibbonAction({
    id: 'export-metadata-cache',
    title: '导出 Metadata Cache 到 .cnote',
    icon: Download,
    position: 'bottom',
    onClick: () => void metadataCache.exportCache(),
  })
  commands.addCommand({
    id: 'workspace:close-active-leaf',
    name: '关闭当前标签页',
    // Ctrl/Cmd+W 是浏览器保留快捷键，网页无法可靠拦截。
    hotkeys: [{ modifiers: ['Alt'], key: 'w' }],
    checkCallback: (checking) => {
      const leaf = workspace.activeLeaf
      if (!leaf) return false
      if (!checking) leaf.detach()
      return true
    },
  })
  commands.addCommand({
    id: 'workspace:save-active-view',
    name: '保存当前文件',
    hotkeys: [{ modifiers: ['Mod'], key: 's' }],
    checkCallback: (checking) => {
      const view = workspace.activeLeaf?.getView() ?? null
      if (!(view instanceof EditableFileView)) return false
      if (!checking) void view.save()
      return true
    },
  })
  const stopActiveFileRefresh = workspace.on('active-leaf-change', (leaf) => {
    const path = filePathFromState(leaf?.getViewState()?.state)
    if (!path) return
    void metadataCache.refreshFile(path).catch((error) => {
      console.error(`Current file refresh failed: ${path}`, error)
    })
  })

  return {
    fileManager,
    commands,
    settings,
    dispose: stopActiveFileRefresh,
  }
}

export async function saveEditableWorkspaceViews(
  workspace: Workspace | undefined,
): Promise<void> {
  const views = workspace?.listViewInstances() ?? []
  await Promise.all(
    views
      .filter(
        (view): view is EditableFileView => view instanceof EditableFileView,
      )
      .map((view) => view.save()),
  )
}

export function hasUnsavedWorkspaceChanges(workspace: Workspace): boolean {
  return workspace
    .listViewInstances()
    .some((view) => view instanceof EditableFileView && view.isDirty())
}

export function openSingletonView(
  workspace: Workspace,
  type: string,
  title: string,
): void {
  const existing = workspace
    .listLeaves()
    .find((leaf) => leaf.view.type === type)
  if (existing) {
    workspace.setActiveLeaf(existing.id)
    return
  }
  workspace.createLeaf({ type, title, state: null })
}

function filePathFromState(state: unknown): string | null {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return null
  const path = (state as { path?: unknown }).path
  return typeof path === 'string' && path !== '' ? path : null
}
