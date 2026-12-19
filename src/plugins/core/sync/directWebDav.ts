import { dirname, isVaultInternalPath } from '../../../vault/adapters/VaultAdapter.ts'
import type { OpfsVault } from '../../../vault/adapters/opfs.ts'
import { readPendingFileChanges, recordPendingFileChange, type PendingFileChange } from '../../../vault/adapters/opfsState.ts'
import { isSwapPath } from '../../../vault/adapters/fileSystemWrite.ts'
import { hashBytes } from '../../../lib/hash.ts'
import type { RemoteFileEntry, WebDavProvider } from './remoteProvider.ts'
import { SyncRevisionStore, type SyncFileRevisionState } from './syncStorage.ts'
import type { SyncDownloadResult } from './pullService.ts'

export function canPublish(path: string): boolean {
  return !isVaultInternalPath(path) && !isSwapPath(path)
}

export interface DirectResult extends SyncDownloadResult {
  uploaded: number
  deleted: number
  errors: string[]
}

function confirmed(path: string, providerId: string, remote: string, local: string | null): SyncFileRevisionState {
  return { path, providerId, updatedAt: Date.now(), local, remote, base: { local, remote } }
}

/** OPFS is the working copy. Only a confirmed server version can authorize an overwrite. */
export class DirectWebDavSync {
  private readonly vault: OpfsVault
  private readonly source: WebDavProvider
  private readonly revisions: SyncRevisionStore
  private readonly signal: AbortSignal

  constructor(vault: OpfsVault, source: WebDavProvider, signal: AbortSignal) {
    if (source.readOnly) throw new Error('WebDAV 直连尚未启用')
    this.vault = vault
    this.source = source
    this.signal = signal
    this.revisions = new SyncRevisionStore(vault.cacheKey)
    if (source.openList) {
      source.onMaterialized = async (path, bytes, revision) => {
        const hash = await hashBytes(bytes)
        signal.throwIfAborted()
        if (vault.getRemoteSource() !== source) throw new Error('WebDAV 连接已变更')
        await this.revisions.patch(new Map([[path, confirmed(path, source.id, revision, hash)]]))
      }
    }
  }

  async run(refresh: boolean): Promise<DirectResult> {
    const { vault, source, signal } = this
    const result: DirectResult = {
      uploaded: 0, deleted: 0, downloaded: 0, skipped: 0, bytes: 0,
      conflicts: [], errors: [], configurationDownloaded: false,
    }
    signal.throwIfAborted()
    if (vault.getRemoteSource() !== source) throw new Error('WebDAV 连接已变更')
    if (refresh) await vault.refreshRemoteFiles()
    const catalog = vault.getRemoteFiles()
    const states = await this.revisions.read()
    for (const [path, state] of states)
      if (state.providerId !== source.id || !canPublish(path)) states.delete(path)

    const pending = new Map((await readPendingFileChanges(vault.cacheKey, true))
      .filter(change => canPublish(change.path)).map(change => [change.path, change]))
    const acknowledged: PendingFileChange[] = []
    const changes = new Map<string, SyncFileRevisionState | null>()
    const updates = new Map<string, RemoteFileEntry | null>()
    const folders = new Set<string>()
    const remember = (path: string, revision: string | null, conflict = false, hash: string | null = null) => {
      const state = conflict || !revision
        ? { path, providerId: source.id, updatedAt: Date.now(), local: null, remote: revision, base: null }
        : confirmed(path, source.id, revision, hash)
      states.set(path, state)
      if (!refresh || source.openList) changes.set(path, state)
      if (conflict) result.conflicts.push(path)
    }
    const failure = (path: string, error: unknown) => {
      signal.throwIfAborted()
      result.errors.push(`${path}：${error instanceof Error ? error.message : String(error)}`)
    }

    if (refresh) {
      // Include existing files even when they came from an older pull-only source
      // and have no pending record. A historic local delete grants no remote rights.
      for (const [path, change] of pending) {
        if (change.operation === 'remove' && change.destination !== source.id) {
          acknowledged.push(change)
          pending.delete(path)
        }
      }
      const batches = await vault.scanAll({ include: entry => canPublish(entry.path) })
      const local = new Set<string>()
      for (const batch of batches) {
        for (const { path, kind, stat } of batch.entries) {
          if (stat.availability === 'remote') continue
          if (kind === 'folder') {
            if (!catalog.has(path)) folders.add(path)
            continue
          }
          local.add(path)
          if (!pending.has(path) && !states.has(path))
            pending.set(path, await recordPendingFileChange(vault.cacheKey, path, 'set'))
        }
      }
      for (const [path, entry] of catalog) {
        signal.throwIfAborted()
        if (entry.folder || pending.has(path)) continue
        const base = states.get(path)?.base?.remote
        if (!local.has(path) || base === entry.revision) {
          // A directory listing alone must never establish a content baseline.
          if (!source.openList) remember(path, entry.revision)
          result.skipped++
        } else if (base) {
          try {
            const written = await vault.downloadRemoteFile(path)
            if (!source.openList) remember(path, entry.revision)
            result.downloaded++
            result.bytes += written.size
          } catch (error) { failure(path, error) }
        } else {
          remember(path, entry.revision, true)
        }
      }
      // Keep a cached file and its last confirmed version after a remote removal.
      for (const [path, state] of states) {
        if (!catalog.has(path) && !pending.has(path)) {
          if (!local.has(path)) {
            states.delete(path)
            changes.set(path, null)
          } else {
            state.remote = null
            changes.set(path, state)
          }
        }
      }
    }

    const ensureFolders = async (path: string) => {
      const missing: string[] = []
      for (let dir = path; dir && !catalog.has(dir) && !updates.has(dir); dir = dirname(dir))
        missing.unshift(dir)
      for (const dir of missing) {
        signal.throwIfAborted()
        await source.createFolder(dir)
        updates.set(dir, { path: dir, folder: true, size: 0, revision: 'folder' })
      }
    }
    for (const dir of folders) {
      try { await ensureFolders(dir) }
      catch (error) { failure(dir, error) }
    }

    for (const change of pending.values()) {
      signal.throwIfAborted()
      if (change.operation !== 'set') continue
      const { path } = change
      const entry = catalog.get(path)
      const base = states.get(path)?.base?.remote ?? null
      try {
        if (entry?.folder || !(await vault.localStat(path))) {
          remember(path, entry?.revision ?? null, true)
          continue
        }
        const bytes = await vault.readBinary(path)
        await ensureFolders(dirname(path))
        if (source.openList) {
          const baseline = states.get(path)?.base?.local ?? null
          const verified = await source.publishByContent(path, bytes, baseline, !entry && !states.has(path))
          if (!verified) {
            remember(path, entry?.revision ?? null, true)
            continue
          }
          if (verified.uploaded) result.uploaded++
          const revision = !verified.uploaded && entry ? entry.revision : `sha256:${verified.hash}`
          remember(path, revision, false, verified.hash)
          updates.set(path, { path, size: bytes.length, revision })
          acknowledged.push(change)
          continue
        }
        // First contact with a name already in use: only adopt identical bytes.
        // Never advance a dirty file's base just because a fresh listing arrived.
        const compare = states.get(path)?.base === null ||
          (entry && (!base || (refresh && base !== entry.revision)))
        const revision = compare
          ? await source.matchContent(path, bytes, entry?.revision)
          : await source.publish(path, bytes, base)
        if (!revision) {
          remember(path, entry?.revision ?? null, true)
          continue
        }
        if (!compare) result.uploaded++
        remember(path, revision)
        updates.set(path, { path, size: bytes.length, revision })
        acknowledged.push(change)
      } catch (error) { failure(path, error) }
    }

    // A move is represented by a set and a remove. Never delete the source
    // while a destination is missing or in conflict.
    if (!result.errors.length && !result.conflicts.length) {
      for (const change of pending.values()) {
        if (change.operation !== 'remove' || change.destination !== source.id) continue
        signal.throwIfAborted()
        const { path } = change
        const base = states.get(path)?.base?.remote
        const entry = catalog.get(path)
        try {
          if (await vault.localStat(path)) {
            remember(path, entry?.revision ?? null, true)
            continue
          }
          const removed = !entry?.folder && (source.openList
            ? await source.deleteByContent(path, states.get(path)?.base?.local ?? null)
            : !entry || (base && await source.deleteFile(path, base)))
          if (!removed) {
            remember(path, entry?.revision ?? null, true)
            continue
          }
          if (entry) result.deleted++
          updates.set(path, null)
          states.delete(path)
          changes.set(path, null)
          acknowledged.push(change)
        } catch (error) { failure(path, error) }
      }
    }

    signal.throwIfAborted()
    if (refresh || pending.size) {
      // Lazy OPFS reads can commit baselines while this batch is in flight.
      if (refresh && !source.openList) await this.revisions.save(states)
      else await this.revisions.patch(changes)
      await vault.acceptPublished(source, updates, acknowledged)
    }
    return result
  }
}
