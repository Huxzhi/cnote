import { Events } from '../events.ts'
import type { Vault } from '../vault/vault.ts'
import { dirname, splitPath } from '../vault/vault.ts'
import {
  fileHashMap,
  planFileSync,
  type FileSyncOperation,
  type SyncFileEntry,
} from './fileSync.ts'
import { isSyncFilePath, scanVaultForSync } from './scanVault.ts'
import { SyncStateStore } from './SyncStateStore.ts'
import type { SyncFileStore } from './SyncFileStore.ts'

export type SyncEngineState =
  | 'idle'
  | 'preparing'
  | 'scanning'
  | 'transferring'
  | 'completed'
  | 'error'

export interface SyncTarget {
  /** Stable account/root identifier; persisted locally only as a hash. */
  id: string
  remote: SyncFileStore
}

export type SyncConflict = Extract<FileSyncOperation, { type: 'conflict' }>

export interface SyncResult {
  changedPaths: string[]
  uploaded: number
  downloaded: number
  deleted: number
  conflicts: SyncConflict[]
}

export type SyncEngineEvents = {
  state: (state: SyncEngineState) => void
  dirty: (paths: readonly string[]) => void
  conflict: (conflicts: readonly SyncConflict[]) => void
  completed: (result: SyncResult) => void
  error: (error: unknown) => void
}

/** Synchronizes file bodies between an OPFS working Vault and one remote. */
export class SyncEngine extends Events<SyncEngineEvents> {
  private vault: Vault | null = null
  private target: SyncTarget | null = null
  private unsubscribers: Array<() => void> = []
  private dirtyPaths = new Set<string>()
  private running: Promise<SyncResult> | null = null
  private currentState: SyncEngineState = 'idle'

  setVault(vault: Vault | null): void {
    this.unbindVault()
    this.vault = vault
    this.dirtyPaths.clear()
    if (!vault) {
      this.setState('idle')
      return
    }
    this.unsubscribers = [
      vault.on('create', (path) => this.markDirty(path)),
      vault.on('modify', (path) => this.markDirty(path)),
      vault.on('delete', (path) => this.markDirty(path)),
      vault.on('rename', (oldPath, newPath) => {
        this.markDirty(oldPath)
        this.markDirty(newPath)
      }),
    ]
  }

  setTarget(target: SyncTarget | null): void {
    if (!target) {
      this.target = null
      return
    }
    if (target.id.trim() === '') throw new Error('Sync target id is required')
    this.target = target
  }

  getTarget(): SyncTarget | null {
    return this.target
  }

  getState(): SyncEngineState {
    return this.currentState
  }

  getDirtyPaths(): readonly string[] {
    return [...this.dirtyPaths].sort()
  }

  sync(): Promise<SyncResult> {
    if (this.running) return this.running
    const run = this.runSync()
    this.running = run
    void run.finally(() => {
      if (this.running === run) this.running = null
    }).catch(() => {})
    return run
  }

  dispose(): void {
    this.unbindVault()
    this.vault = null
    this.target = null
    this.dirtyPaths.clear()
    this.setState('idle')
  }

  private async runSync(): Promise<SyncResult> {
    const vault = this.vault
    const target = this.target
    if (!vault) throw new Error('SyncEngine has no active OPFS Vault')
    if (!target) throw new Error('SyncEngine has no remote target')
    if (target.remote === vault)
      throw new Error('SyncEngine remote target must differ from OPFS Vault')

    try {
      this.setState('preparing')
      const stateStore = new SyncStateStore(vault, target.id)
      const baseHashes = await stateStore.load()

      this.setState('scanning')
      let [localFiles, remoteFiles] = await Promise.all([
        scanVaultForSync(vault),
        scanVaultForSync(target.remote),
      ])
      const operations = planFileSync(localFiles, remoteFiles, baseHashes)
      const conflicts = operations.filter(
        (operation): operation is SyncConflict => operation.type === 'conflict',
      )
      if (conflicts.length > 0) this.trigger('conflict', conflicts)

      this.setState('transferring')
      const knownRemoteContent = await this.applyOperations(
        vault,
        target.remote,
        localFiles,
        remoteFiles,
        operations,
      )
      ;[localFiles, remoteFiles] = await Promise.all([
        scanVaultForSync(vault, localFiles),
        scanVaultForSync(target.remote, remoteFiles, knownRemoteContent),
      ])
      await stateStore.save(convergedBase(
        localFiles,
        remoteFiles,
        operations,
        baseHashes,
      ))

      const changedPaths = operations
        .filter((operation) => operation.type !== 'conflict')
        .map((operation) => operation.path)
      for (const path of changedPaths) this.dirtyPaths.delete(path)
      const result: SyncResult = {
        changedPaths: [...new Set(changedPaths)].sort(),
        uploaded: countOperations(operations, 'upload'),
        downloaded: countOperations(operations, 'download'),
        deleted: countOperations(operations, 'delete-local') +
          countOperations(operations, 'delete-remote'),
        conflicts,
      }
      this.trigger('dirty', this.getDirtyPaths())
      this.setState('completed')
      this.trigger('completed', result)
      return result
    } catch (error) {
      this.setState('error')
      this.trigger('error', error)
      throw error
    } finally {
      queueMicrotask(() => {
        if (this.currentState === 'completed' || this.currentState === 'error')
          this.setState('idle')
      })
    }
  }

  private async applyOperations(
    localVault: Vault,
    remoteVault: SyncFileStore,
    localFiles: readonly SyncFileEntry[],
    remoteFiles: readonly SyncFileEntry[],
    operations: readonly FileSyncOperation[],
  ): Promise<Map<string, { hash: string; size: number }>> {
    const localByPath = new Map(localFiles.map((entry) => [entry.path, entry]))
    const remoteByPath = new Map(remoteFiles.map((entry) => [entry.path, entry]))
    const knownRemoteContent = new Map<
      string,
      { hash: string; size: number }
    >()
    // Immutable archive objects must become visible before their mutable HEAD.
    // This is a file-transfer ordering rule; Sync never parses archive data.
    for (const operation of [...operations].sort(compareTransferOrder)) {
      switch (operation.type) {
        case 'upload': {
          const entry = localByPath.get(operation.path)
          if (!entry?.contentHash)
            throw new Error(`Missing local hash: ${operation.path}`)
          await ensureParentDirs(remoteVault, operation.path)
          const content = await localVault.readBinary(operation.path)
          if ((await hashBytes(content)) !== entry.contentHash)
            throw new Error(`Local file changed during sync: ${operation.path}`)
          await remoteVault.writeBinary(operation.path, content)
          knownRemoteContent.set(operation.path, {
            hash: entry.contentHash,
            size: content.byteLength,
          })
          break
        }
        case 'download': {
          const entry = remoteByPath.get(operation.path)
          if (!entry?.contentHash)
            throw new Error(`Missing remote hash: ${operation.path}`)
          await ensureParentDirs(localVault, operation.path)
          const content = await remoteVault.readBinary(operation.path)
          if ((await hashBytes(content)) !== entry.contentHash)
            throw new Error(`Remote file changed during sync: ${operation.path}`)
          await localVault.writeBinary(operation.path, content)
          break
        }
        case 'delete-local':
          if (await localVault.stat(operation.path))
            await localVault.remove(operation.path)
          break
        case 'delete-remote':
          if (await remoteVault.stat(operation.path))
            await remoteVault.remove(operation.path)
          break
        case 'conflict':
          break
      }
    }
    return knownRemoteContent
  }

  private markDirty(path: string): void {
    if (!isSyncFilePath(path)) return
    this.dirtyPaths.add(path)
    this.trigger('dirty', this.getDirtyPaths())
  }

  private setState(state: SyncEngineState): void {
    if (this.currentState === state) return
    this.currentState = state
    this.trigger('state', state)
  }

  private unbindVault(): void {
    for (const unsubscribe of this.unsubscribers) unsubscribe()
    this.unsubscribers = []
  }
}

function convergedBase(
  localFiles: readonly SyncFileEntry[],
  remoteFiles: readonly SyncFileEntry[],
  operations: readonly FileSyncOperation[],
  previous: ReadonlyMap<string, string>,
): Map<string, string> {
  const local = fileHashMap(localFiles)
  const remote = fileHashMap(remoteFiles)
  const conflictPaths = new Set(
    operations
      .filter((operation) => operation.type === 'conflict')
      .map((operation) => operation.path),
  )
  const next = new Map<string, string>()
  for (const path of new Set([...local.keys(), ...remote.keys()])) {
    const hash = local.get(path)
    if (hash && hash === remote.get(path)) next.set(path, hash)
  }
  for (const path of conflictPaths) {
    const hash = previous.get(path)
    if (hash) next.set(path, hash)
  }
  return next
}

async function ensureParentDirs(vault: SyncFileStore, path: string): Promise<void> {
  let current = ''
  for (const segment of splitPath(dirname(path))) {
    current = current ? `${current}/${segment}` : segment
    const stat = await vault.stat(current)
    if (!stat) await vault.mkdir(current)
    else if (stat.kind !== 'folder')
      throw new Error(`Sync parent is not a folder: ${current}`)
  }
}

async function hashBytes(content: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    Uint8Array.from(content).buffer,
  )
  return [...new Uint8Array(digest)]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')
}

function countOperations(
  operations: readonly FileSyncOperation[],
  type: FileSyncOperation['type'],
): number {
  return operations.filter((operation) => operation.type === type).length
}

function compareTransferOrder(
  left: FileSyncOperation,
  right: FileSyncOperation,
): number {
  return transferPriority(left.path) - transferPriority(right.path) ||
    left.path.localeCompare(right.path)
}

function transferPriority(path: string): number {
  return path.startsWith('.cnote/index/') && path.endsWith('/HEAD.json')
    ? 1
    : 0
}
