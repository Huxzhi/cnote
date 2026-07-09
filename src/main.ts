import './workspace/workspace.css'
import './views/views.css'
import { createWorkspace } from './workspace/workspace.ts'
import { MemoryVault } from './vault/vault.ts'
import {
  openVaultViaPicker,
  reopenStoredVault,
  getStoredVaultInfo,
} from './vault/fsAccess.ts'
import { createMarkdownEditorView } from './views/editor.ts'
import { createFileTreeView } from './views/fileTree.ts'
import { createSettingsView } from './views/settings.ts'
import { App } from './app.ts'
import { PluginManager } from './plugins.ts'
import { recentFilesPlugin } from './plugins/recentFiles.ts'
import { Settings } from 'lucide'

const appRoot = document.querySelector<HTMLDivElement>('#app')!
const ws = createWorkspace(appRoot, window.localStorage)
ws.setStatusBar('left', 'cnote workspace')

// ---- 应用上下文与 vault ----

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

// ---- 视图注册 ----

ws.registerView(
  'markdown',
  createMarkdownEditorView({
    getVault: () => app.getVault(),
    workspace: ws,
    onVaultChanged: (cb) => void app.on('vault-changed', cb),
  }),
)

ws.registerView(
  'file-tree',
  createFileTreeView({
    getVault: () => app.getVault(),
    onVaultChanged: (cb) => void app.on('vault-changed', cb),
    getStoredVaultName: async () => {
      if (useMemoryVault) return null
      const info = await getStoredVaultInfo().catch(() => null)
      return info?.name ?? null
    },
    openStoredVault: async () => {
      const v = await reopenStoredVault({ request: true }).catch(() => null)
      if (v) app.setVault(v)
      return v !== null
    },
    openNewVault: async () => {
      try {
        app.setVault(await openVaultViaPicker())
        return true
      } catch {
        return false // 用户取消 picker
      }
    },
    openFile: (path) => app.openFile(path),
  }),
)

// ---- 插件宿主 ----

const pluginManager = new PluginManager(app, window.localStorage, [recentFilesPlugin])
ws.registerView('settings', createSettingsView(pluginManager))
ws.addRibbonAction({
  id: 'settings',
  title: '设置',
  icon: Settings,
  onClick: () => app.openViewTab('settings', '设置'),
})
void pluginManager.loadInitial()

// ---- 启动 ----

// 左侧栏没有文件树 leaf 时补一个
if (!ws.listLeaves().some((l) => l.view.type === 'file-tree')) {
  ws.createLeaf({ type: 'file-tree', title: '文件' }, { region: 'left' })
}

// 已授权时静默重开上次的文件夹
if (!useMemoryVault) {
  void reopenStoredVault()
    .then((v) => {
      if (v) app.setVault(v)
    })
    .catch(() => {})
}
