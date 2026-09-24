import { createManagedVault, listManagedVaults, type OpfsVault } from './vault/adapters/opfs.ts'
import { SyncConfigStore } from './plugins/core/sync/syncStorage.ts'
import { SyncDownloadService } from './plugins/core/sync/pullService.ts'
import { createRemoteProvider } from './plugins/core/sync/remoteProvider.ts'
import type { GitHubSyncConfig } from './plugins/core/sync/syncConfig.ts'

export const DEMO_CONFIG: GitHubSyncConfig = {
  provider: 'github', owner: 'huxzhi', repository: 'cnote-demo-vault',
  branch: 'main', rootPath: 'vault', token: '',
}

export async function createDemoVault(): Promise<OpfsVault> {
  const names = new Set((await listManagedVaults()).map(vault => vault.name))
  let name = 'Cnote 示例'
  for (let suffix = 2; names.has(name); suffix++) name = `Cnote 示例 ${suffix}`
  return createManagedVault(name)
}

export async function syncDemoVault(vault: OpfsVault, progress: (message: string) => void): Promise<void> {
  progress('正在同步示例目录…')
  await new SyncConfigStore(vault.cacheKey).save(DEMO_CONFIG)
  await new SyncDownloadService(vault).download(createRemoteProvider(DEMO_CONFIG))
  const files = [...vault.getRemoteFiles().values()].filter(file => !file.path.startsWith('.cnote/'))
  if (!files.some(file => file.path === 'Home.md')) throw new Error('示例库中没有找到 Home.md')
  // This small showcase is downloaded up front so metadata-based demos work
  // on first open. Ordinary user Vaults retain their sparse download behavior.
  for (const [index, file] of files.entries()) {
    progress(`正在下载示例 ${index + 1}/${files.length}…`)
    if (!(await vault.localStat(file.path))) await vault.downloadRemoteFile(file.path)
  }
}
