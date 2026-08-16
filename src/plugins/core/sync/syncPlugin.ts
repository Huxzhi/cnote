import { RefreshCw } from 'lucide'
import { Notice } from '../../../components/Notice.ts'
import {
  SyncEngine,
  type SyncEngineEvents,
  type SyncEngineState,
  type SyncResult,
  type SyncTarget,
} from '../../../sync/SyncEngine.ts'
import { Plugin } from '../../plugins.ts'

export interface SyncApi {
  sync(): Promise<SyncResult>
  getState(): SyncEngineState
  getDirtyPaths(): readonly string[]
  setTarget(target: SyncTarget | null): void
  getTarget(): SyncTarget | null
  on<K extends keyof SyncEngineEvents>(
    name: K,
    listener: SyncEngineEvents[K],
  ): () => void
}

export class SyncPlugin extends Plugin {
  static manifest = {
    id: 'sync',
    name: '同步',
    description: '在远端文件存储与浏览器 OPFS 工作库之间同步文件。',
  }

  private engine: SyncEngine | null = null

  onload(): void {
    const engine = new SyncEngine()
    this.engine = engine
    engine.setVault(this.app.vault)
    this.register(() => engine.dispose())
    this.register(
      engine.on('state', (state) => {
        this.app.workspace.setStatusBar(
          'right',
          state === 'idle' ? '' : syncStatusText(state),
        )
      }),
    )

    const sync = () => this.runWithNotice()
    this.addRibbonIcon({
      id: 'sync',
      title: '同步',
      icon: RefreshCw,
      position: 'bottom',
      onClick: sync,
    })
    this.addCommand({
      id: 'sync-now',
      name: '立即同步',
      callback: sync,
    })
    this.registerApi<SyncApi>({
      sync: () => this.runSync(),
      getState: () => engine.getState(),
      getDirtyPaths: () => engine.getDirtyPaths(),
      setTarget: (target) => engine.setTarget(target),
      getTarget: () => engine.getTarget(),
      on: (name, listener) => engine.on(name, listener),
    })
  }

  onunload(): void {
    this.engine = null
    this.app.workspace.setStatusBar('right', '')
  }

  private async runWithNotice(): Promise<void> {
    const engine = this.engine
    if (!engine) return
    try {
      const result = await this.runSync()
      const transferText =
        `上传 ${result.uploaded}，下载 ${result.downloaded}，删除 ${result.deleted}`
      const conflictText = result.conflicts.length > 0
        ? `，${result.conflicts.length} 个冲突待处理`
        : ''
      new Notice(`同步完成：${transferText}${conflictText}`)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      new Notice(`同步失败：${detail}`)
    }
  }

  private async runSync(): Promise<SyncResult> {
    const engine = this.engine
    if (!engine) throw new Error('同步插件尚未加载')
    // The app coordinates the two independent services: materialize the
    // database archive into OPFS, transfer files, then import any pulled HEAD.
    await this.app.databaseArchive.exportDatabase()
    const result = await engine.sync()
    await this.app.databaseArchive.importDatabase()
    return result
  }
}

function syncStatusText(state: SyncEngineState): string {
  switch (state) {
    case 'preparing':
      return '正在准备同步…'
    case 'scanning':
      return '正在扫描远端变化…'
    case 'transferring':
      return '正在传输文件…'
    case 'completed':
      return '同步完成'
    case 'error':
      return '同步失败'
    case 'idle':
      return ''
  }
}
