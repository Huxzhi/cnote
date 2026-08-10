import {
  acknowledgeDeviceSyncOutbox,
  commitDeviceVaultRecords,
  type DeviceSyncOutboxRecord,
  readDeviceSyncOutbox,
  readDeviceVaultRecords,
  readDeviceVaultState,
  replaceDeviceVaultRecords,
  writeDeviceVaultState,
} from '../cache/deviceCache.ts'
import type { ListItem, WikiLinkInfo } from '../metadata/types.ts'
import { isPortableVaultPath } from './vault.ts'

export interface VaultRecordMetadata {
  frontmatter: Record<string, unknown>
  aliases: string[]
  links: WikiLinkInfo[]
  tags: string[]
  lists: ListItem[]
}

export interface VaultRecordValue {
  path: string
  name: string
  kind: 'file' | 'folder'
  mtime: number
  size: number
  sourceRevision?: string
  contentHash?: string
  recordHash: string
}

export interface VaultRecord extends VaultRecordValue {
  localRevision: number
}

/** Portable records join asynchronously stored metadata at export time. */
export interface PortableVaultRecord extends VaultRecordValue {
  metadata?: VaultRecordMetadata
}

export interface VaultRecordState {
  portableHeadHash?: string
}

export interface VaultRecordSnapshot {
  records: VaultRecord[]
  state: VaultRecordState
}

type IndexEntry = Omit<
  VaultRecordValue,
  'recordHash'
> & { contentHash?: string }

const stores = new Map<string, VaultRecordStore>()

/** Path-keyed persistence boundary for VaultIndex and the export journal. */
export function getVaultRecordStore(vaultKey: string): VaultRecordStore {
  let store = stores.get(vaultKey)
  if (!store) {
    store = new VaultRecordStore(vaultKey)
    stores.set(vaultKey, store)
  }
  return store
}

export class VaultRecordStore {
  private readonly vaultKey: string
  private queue: Promise<unknown> = Promise.resolve()

  constructor(vaultKey: string) {
    this.vaultKey = vaultKey
  }

  async load(): Promise<VaultRecordSnapshot> {
    await this.queue
    const rawRecords = await readDeviceVaultRecords(this.vaultKey)
    const records = rawRecords.filter(isVaultRecord)
    const rawState = await readDeviceVaultState(this.vaultKey)
    const state = parseState(rawState)
    if (records.length !== rawRecords.length)
      await replaceDeviceVaultRecords(this.vaultKey, records, state)
    return { records: records.sort(comparePath), state }
  }

  saveIndex(entries: readonly IndexEntry[]): Promise<void> {
    return this.enqueue(async () => {
      const snapshot = await this.loadUnqueued()
      const before = new Map(snapshot.records.map((record) => [record.path, record]))
      const upserts: VaultRecord[] = []
      const outbox: DeviceSyncOutboxRecord[] = []
      const seen = new Set<string>()
      for (const entry of entries) {
        if (!isPortableVaultPath(entry.path)) continue
        seen.add(entry.path)
        const previous = before.get(entry.path)
        const draft: Omit<VaultRecordValue, 'recordHash'> = {
          path: entry.path,
          name: entry.name,
          kind: entry.kind,
          mtime: entry.mtime,
          size: entry.size,
          ...(entry.sourceRevision
            ? { sourceRevision: entry.sourceRevision }
            : {}),
          ...(entry.contentHash ? { contentHash: entry.contentHash } : {}),
        }
        const recordHash = await hashVaultRecordValue(draft)
        if (previous?.recordHash === recordHash) continue
        const localRevision = (previous?.localRevision ?? 0) + 1
        const record: VaultRecord = { ...draft, recordHash, localRevision }
        upserts.push(record)
        outbox.push(toOutbox(this.vaultKey, record.path, 'set', localRevision, recordHash))
      }

      const removes = snapshot.records
        .map((record) => record.path)
        .filter((path) => !seen.has(path))
      for (const path of removes) {
        const previous = before.get(path)!
        outbox.push(toOutbox(
          this.vaultKey,
          path,
          'remove',
          previous.localRevision + 1,
        ))
      }
      if (upserts.length === 0 && removes.length === 0) return
      await commitDeviceVaultRecords(this.vaultKey, {
        upserts: upserts.map((record) => ({ path: record.path, value: record })),
        removes,
        outbox,
      })
    })
  }

  /**
   * Imports a changed HEAD without discarding local work. Remote records form
   * the new base, then the path-coalesced local outbox is replayed on top.
   */
  mergePortable(
    remote: readonly PortableVaultRecord[],
    portableHeadHash: string,
  ): Promise<void> {
    return this.enqueue(async () => {
      const local = await this.loadUnqueued()
      if (local.state.portableHeadHash === portableHeadHash) return
      const pending = await readDeviceSyncOutbox(this.vaultKey)
      const localByPath = new Map(local.records.map((record) => [record.path, record]))
      const merged = new Map<string, VaultRecord>()
      for (const value of remote) {
        if (!isPortableVaultRecord(value)) continue
        const previous = localByPath.get(value.path)
        const { metadata: _metadata, ...pathRecord } = value
        merged.set(value.path, {
          ...pathRecord,
          localRevision: previous?.localRevision ?? 0,
        })
      }
      for (const operation of pending) {
        if (operation.operation === 'remove') merged.delete(operation.path)
        else {
          const value = localByPath.get(operation.path)
          if (value) merged.set(operation.path, value)
        }
      }
      await replaceDeviceVaultRecords(
        this.vaultKey,
        [...merged.values()].sort(comparePath),
        { portableHeadHash } satisfies VaultRecordState,
      )
    })
  }

  async pending(): Promise<DeviceSyncOutboxRecord[]> {
    await this.queue
    return (await readDeviceSyncOutbox(this.vaultKey)).sort(comparePath)
  }

  async acknowledgePublished(
    published: readonly Pick<DeviceSyncOutboxRecord, 'path' | 'localRevision'>[],
    portableHeadHash: string,
  ): Promise<void> {
    await this.enqueue(async () => {
      await acknowledgeDeviceSyncOutbox(this.vaultKey, published)
      await writeDeviceVaultState(this.vaultKey, {
        portableHeadHash,
      } satisfies VaultRecordState)
    })
  }

  clear(): Promise<void> {
    return this.enqueue(async () => {
      await replaceDeviceVaultRecords(this.vaultKey, [], {})
    })
  }

  flush(): Promise<unknown> {
    return this.queue
  }

  private async loadUnqueued(): Promise<VaultRecordSnapshot> {
    const rawRecords = await readDeviceVaultRecords(this.vaultKey)
    return {
      records: rawRecords.filter(isVaultRecord).sort(comparePath),
      state: parseState(await readDeviceVaultState(this.vaultKey)),
    }
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation, operation)
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }
}

function toOutbox(
  vaultKey: string,
  path: string,
  operation: DeviceSyncOutboxRecord['operation'],
  localRevision: number,
  recordHash?: string,
): DeviceSyncOutboxRecord {
  return {
    vaultKey,
    path,
    operation,
    localRevision,
    changedAt: Date.now(),
    ...(recordHash ? { recordHash } : {}),
  }
}

function parseState(value: unknown): VaultRecordState {
  if (!isRecord(value)) return {}
  return isHash(value.portableHeadHash)
    ? { portableHeadHash: value.portableHeadHash }
    : {}
}

function isVaultRecord(value: unknown): value is VaultRecord {
  if (!isPortableVaultRecord(value)) return false
  const localRevision = (value as unknown as Record<string, unknown>).localRevision
  return value.metadata === undefined &&
    Number.isInteger(localRevision) && (localRevision as number) >= 0
}

export function isPortableVaultRecord(
  value: unknown,
): value is PortableVaultRecord {
  return isRecord(value) &&
    isPortableVaultPath(value.path) &&
    typeof value.name === 'string' &&
    (value.kind === 'file' || value.kind === 'folder') &&
    typeof value.mtime === 'number' &&
    typeof value.size === 'number' &&
    (value.sourceRevision === undefined || typeof value.sourceRevision === 'string') &&
    (value.contentHash === undefined || isHash(value.contentHash)) &&
    (value.metadata === undefined || isMetadata(value.metadata)) &&
    isHash(value.recordHash)
}

function isMetadata(value: unknown): value is VaultRecordMetadata {
  return isRecord(value) &&
    isRecord(value.frontmatter) &&
    Array.isArray(value.aliases) &&
    Array.isArray(value.links) &&
    Array.isArray(value.tags) &&
    Array.isArray(value.lists)
}

function isHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function comparePath<T extends { path: string }>(left: T, right: T): number {
  return left.path.localeCompare(right.path)
}

export async function hashVaultRecordValue(
  value: Omit<VaultRecordValue, 'recordHash'>,
): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(stableStringify(value)),
  )
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value))
    return `[${value.map(stableStringify).join(',')}]`
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map((key) =>
      `${JSON.stringify(key)}:${stableStringify(value[key])}`
    ).join(',')}}`
  }
  return JSON.stringify(value)
}
