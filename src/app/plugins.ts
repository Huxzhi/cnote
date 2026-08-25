import { Settings } from 'lucide'
import type { App } from '../App.ts'
import { CalendarPlugin } from '../plugins/calendar/calendar.ts'
import { BacklinksPlugin } from '../plugins/core/backlinks/backlinks.ts'
import { BasesPlugin } from '../plugins/core/bases/bases.ts'
import { DailyNotesPlugin } from '../plugins/core/daily-notes/dailyNotes.ts'
import { MarkdownEditorPlugin } from '../plugins/core/editor/markdownEditor.ts'
import { FileExplorerPlugin } from '../plugins/core/file-explorer/fileExplorer.ts'
import { ImageViewerPlugin } from '../plugins/core/image-viewer/imageViewerPlugin.ts'
import { PdfViewerPlugin } from '../plugins/core/pdf-viewer/pdfViewerPlugin.ts'
import { SearchPlugin } from '../plugins/core/search/search.ts'
import { SyncPlugin } from '../plugins/core/sync/syncPlugin.ts'
import { TagsPlugin } from '../plugins/core/tags/tags.ts'
import { TemplatesPlugin } from '../plugins/core/templates/templates.ts'
import { ExcalidrawPlugin } from '../plugins/excalidraw/excalidrawPlugin.ts'
import { FolderOverviewPlugin } from '../plugins/folder-overview/folderOverviewPlugin.ts'
import { GlobalGraphPlugin } from '../plugins/global-graph/globalGraphPlugin.ts'
import { PluginManager } from '../plugins/plugins.ts'
import { RecentFilesPlugin } from '../plugins/recent-files/recentFiles.ts'
import { openSettingsModal } from '../settings/index.ts'
import type { VaultConfigStore } from '../vault/config.ts'

/** Creates the built-in plugin catalog and registers the App settings entry. */
export function createAppPluginManager(
  app: App,
  config: VaultConfigStore,
  container: HTMLElement,
): PluginManager {
  const manager = new PluginManager(
    app,
    config,
    [
      RecentFilesPlugin,
      CalendarPlugin,
      GlobalGraphPlugin,
      FolderOverviewPlugin,
    ],
    [
      MarkdownEditorPlugin,
      BasesPlugin,
      BacklinksPlugin,
      FileExplorerPlugin,
      ImageViewerPlugin,
      PdfViewerPlugin,
      SearchPlugin,
      TagsPlugin,
      ExcalidrawPlugin,
      TemplatesPlugin,
      DailyNotesPlugin,
      ...(app.startCondition === 'opfs' ? [SyncPlugin] : []),
    ],
  )
  const openSettings = () =>
    openSettingsModal(
      container,
      manager,
      config,
      app.commands,
      app.settings,
      {
        exportCache: () => app.metadataCache.exportCache(),
        isBackgroundFileScanningEnabled: () =>
          app.isBackgroundFileScanningEnabled(),
        setBackgroundFileScanning: (enabled) =>
          app.setBackgroundFileScanning(enabled),
        getFileExcludePatterns: () => app.getFileExcludePatterns(),
        setFileExcludePatterns: (patterns) =>
          app.setFileExcludePatterns(patterns),
        getMetadataCachePath: () => app.getMetadataCachePath(),
        setMetadataCachePath: (path) => app.setMetadataCachePath(path),
      },
      app,
    )
  app.workspace.addRibbonAction({
    id: 'settings',
    title: '设置',
    icon: Settings,
    position: 'bottom',
    onClick: openSettings,
  })
  app.commands.addCommand({
    id: 'app:open-settings',
    name: '打开设置',
    hotkeys: [{ modifiers: ['Mod'], key: ',' }],
    callback: openSettings,
  })
  return manager
}
