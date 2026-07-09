import type { Vault } from '../../../vault/vault.ts'
import {
  getStoredVaultInfo,
  openVaultViaPicker,
  reopenStoredVault,
} from '../../../vault/fsAccess.ts'
import { Plugin } from '../../plugins.ts'
import { createFileTreeView } from './fileTree.ts'

// 核心插件：注册左侧栏文件树，并负责“选择/重开文件夹”的入口（File
// System Access 后端只有文件树 UI 需要，所以放在这里而非 App）。
export class FileExplorerPlugin extends Plugin {
  static manifest = {
    id: 'file-explorer',
    name: '文件浏览器',
    description: '左侧栏文件树，支持惰性展开与文件增删改。',
  }

  // main.ts 注入的“切换 vault”回调（切库需要重建整个应用）
  private static openVault: (vault: Vault) => void = () => {}
  static setOpenVault(fn: (vault: Vault) => void): void {
    FileExplorerPlugin.openVault = fn
  }

  onload(): void {
    this.registerView(
      'file-tree',
      createFileTreeView({
        getVault: () => this.app.getVault(),
        onVaultChanged: (cb) => void this.app.on('vault-changed', cb),
        getStoredVaultName: async () => {
          const info = await getStoredVaultInfo().catch(() => null)
          return info?.name ?? null
        },
        openStoredVault: async () => {
          const v = await reopenStoredVault({ request: true }).catch(() => null)
          if (v) FileExplorerPlugin.openVault(v) // 切库：重建整个应用
          return v !== null
        },
        openNewVault: async () => {
          try {
            FileExplorerPlugin.openVault(await openVaultViaPicker())
            return true
          } catch {
            return false // 用户取消 picker
          }
        },
        openFile: (path) => this.app.openFile(path),
      }),
    )

    // 左侧栏没有文件树 leaf 时补一个
    const ws = this.app.workspace
    if (!ws.listLeaves().some((l) => l.view.type === 'file-tree')) {
      ws.createLeaf({ type: 'file-tree', title: '文件' }, { region: 'left' })
    }
  }
}
