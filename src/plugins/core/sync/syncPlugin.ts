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
    description: '发布增量文件索引和 metadata 冷启动快照。',
  }

  private engine: SyncEngine | null = null

  onload(): void {
    const engine = new SyncEngine(this.app.vaultIndex, this.app.metadataCache)
    this.engine = engine
    engine.setVault(this.app.getVault())
    this.register(this.app.on('vault-changed', (vault) => engine.setVault(vault)))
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
      sync: () => engine.sync(),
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
      const result = await engine.sync()
      const transferText = result.remoteGeneration === undefined
        ? '已发布本地冷启动索引'
        : `上传 ${result.uploaded}，下载 ${result.downloaded}，删除 ${result.deleted}`
      const conflictText = result.conflicts.length > 0
        ? `，${result.conflicts.length} 个冲突待处理`
        : ''
      new Notice(
        `同步完成：${transferText}${conflictText}；索引 generation ${result.generation}`,
      )
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      new Notice(`同步失败：${detail}`)
    }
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
    case 'publishing':
      return '正在发布索引…'
    case 'completed':
      return '同步完成'
    case 'error':
      return '同步失败'
    case 'idle':
      return ''
  }
}
