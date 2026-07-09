import { Settings } from 'lucide'
import { App } from './app.ts'
import { MarkdownEditorPlugin } from './plugins/core/editor/markdownEditor.ts'
import { FileExplorerPlugin } from './plugins/core/file-explorer/fileExplorer.ts'
import { PluginManager } from './plugins/plugins.ts'
import { RecentFilesPlugin } from './plugins/recent-files/recentFiles.ts'
import { reopenStoredVault } from './vault/fsAccess.ts'
import { MemoryVault } from './vault/vault.ts'
import { openSettingsModal } from './views/settings.ts'
import './views/views.css'
import './workspace/workspace.css'
import { createWorkspace } from './workspace/workspace.ts'

const appRoot = document.querySelector<HTMLDivElement>('#app')!
const ws = createWorkspace(appRoot, window.localStorage)
ws.setStatusBar('left', 'cnote workspace')

const app = new App(ws)

const useMemoryVault =
  new URLSearchParams(location.search).get('vault') === 'memory'
if (useMemoryVault) {
  app.setVault(
    new MemoryVault({
      'welcome.md': '# 欢迎\n\n这是内存 vault，用于无头验证。',
      'notes/a.md': '# A\n\n第一篇笔记。',
      'notes/b.md': '# B',
      'notes/sub/deep.md': '深层文件',
    }),
  )
}

// ---- 插件宿主：编辑器与文件树是核心插件，最近文件是可选插件 ----

const pluginManager = new PluginManager(
  app,
  window.localStorage,
  [RecentFilesPlugin],
  [MarkdownEditorPlugin, FileExplorerPlugin],
)
ws.addRibbonAction({
  id: 'settings',
  title: '设置',
  icon: Settings,
  onClick: () => openSettingsModal(appRoot, pluginManager),
})
void pluginManager.loadInitial()

// 已授权时静默重开上次的文件夹
if (!useMemoryVault) {
  void reopenStoredVault()
    .then((v) => {
      if (v) app.setVault(v)
    })
    .catch(() => {})
}
