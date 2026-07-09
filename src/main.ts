import './workspace/workspace.css'
import './views/views.css'
import { Settings } from 'lucide'
import { createWorkspace } from './workspace/workspace.ts'
import type { Vault } from './vault/vault.ts'
import { MemoryVault } from './vault/vault.ts'
import { reopenStoredVault } from './vault/fsAccess.ts'
import { VaultConfigStore } from './vault/config.ts'
import { App } from './app.ts'
import { PluginManager } from './plugins/plugins.ts'
import { MarkdownEditorPlugin } from './plugins/core/editor/markdownEditor.ts'
import { FileExplorerPlugin } from './plugins/core/file-explorer/fileExplorer.ts'
import { RecentFilesPlugin } from './plugins/recent-files/recentFiles.ts'
import { openSettingsModal } from './views/settings.ts'
import { renderVaultGate } from './views/vaultGate.ts'

const appRoot = document.querySelector<HTMLDivElement>('#app')!

interface RunningApp {
  config: VaultConfigStore
  manager: PluginManager
}
let running: RunningApp | null = null

// 打开/切换 vault：先冲刷并卸载旧的，再从新 vault 的 .cnote 引导整个应用
async function openVault(vault: Vault): Promise<void> {
  if (running) {
    await running.config.flush()
    running.manager.disposeAll()
    running = null
  }
  await bootApp(vault)
}

async function bootApp(vault: Vault): Promise<void> {
  const config = new VaultConfigStore(vault)
  await config.ensureBaseDirs()
  await config.ensureDefaults()
  await config.load()

  appRoot.innerHTML = ''
  const ws = createWorkspace(appRoot, config)
  ws.setStatusBar('left', 'cnote workspace')

  const app = new App(ws, config)
  app.setVault(vault)

  const manager = new PluginManager(
    app,
    config,
    [RecentFilesPlugin],
    [MarkdownEditorPlugin, FileExplorerPlugin],
  )
  ws.addRibbonAction({
    id: 'settings',
    title: '设置',
    icon: Settings,
    onClick: () => openSettingsModal(appRoot, manager),
  })
  // 文件浏览器切库时回到这里
  FileExplorerPlugin.setOpenVault((v) => void openVault(v))
  await manager.loadInitial()

  running = { config, manager }
}

// 启动：内存模式直接引导；否则先试静默重开，失败则显示门控
const useMemoryVault = new URLSearchParams(location.search).get('vault') === 'memory'
if (useMemoryVault) {
  void openVault(
    new MemoryVault({
      'welcome.md': '# 欢迎\n\n这是内存 vault。',
      'notes/a.md': '# A',
    }),
  )
} else {
  void reopenStoredVault()
    .then((v) => {
      if (v) return openVault(v)
      renderVaultGate(appRoot, (picked) => void openVault(picked))
    })
    .catch(() => renderVaultGate(appRoot, (picked) => void openVault(picked)))
}
