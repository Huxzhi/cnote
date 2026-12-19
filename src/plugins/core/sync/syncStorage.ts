import {
  hasIndexedDb,
  requestResult,
  transactionComplete,
  usingIndexedDatabase,
  type IndexedDatabaseDefinition,
} from '../../../lib/db/indexedDb.ts'
import {
  normalizeSyncConfig,
  type SyncConfig,
} from './syncConfig.ts'

const DATABASE: IndexedDatabaseDefinition = {
  name: 'cnote-sync',
  version: 1,
  upgrade(database) {
    for (const name of ['config', 'download-revisions']) {
      if (database.objectStoreNames.contains(name)) continue
      const store = database.createObjectStore(name, {
        keyPath: ['vaultKey', 'key'],
      })
      store.createIndex('vaultKey', 'vaultKey')
    }
  },
}

type SyncStoreName = 'config' | 'download-revisions'

interface SyncStorageRecord {
  vaultKey: string
  key: string
  value: unknown
}

export interface SyncRevisionBase {
  local: string | null
  remote: string | null
}

/** A download accepted from one provider and the latest observed revisions. */
export interface SyncFileRevisionState {
  path: string
  providerId: string
  base: SyncRevisionBase | null
  local: string | null
  remote: string | null
  updatedAt: number
}

const memory = new Map<string, Map<string, unknown>>()

export class SyncConfigStore {
  private readonly vaultKey: string

  constructor(vaultKey: string) {
    this.vaultKey = vaultKey
  }

  async load(): Promise<SyncConfig> {
    const values = await readRecords(this.vaultKey, 'config')
    return parseStoredConfig(values.get('settings'))
  }

  save(config: SyncConfig): Promise<void> {
    return replaceRecords(
      this.vaultKey,
      'config',
      new Map([['settings', normalizeSyncConfig(config)]]),
    )
  }
}

/** Sync-owned confirmation state; Vault and OPFS do not depend on this store. */
export class SyncRevisionStore {
  private readonly vaultKey: string

  constructor(vaultKey: string) {
    this.vaultKey = vaultKey
  }

  async read(): Promise<Map<string, SyncFileRevisionState>> {
    const values = await readRecords(this.vaultKey, 'download-revisions')
    if ([...values].every(([path, value]) =>
      isSyncFileRevisionState(value) && value.path === path)) {
      return values as Map<string, SyncFileRevisionState>
    }
    await replaceRecords(this.vaultKey, 'download-revisions', new Map())
    return new Map()
  }

  save(values: ReadonlyMap<string, SyncFileRevisionState>): Promise<void> {
    return replaceRecords(this.vaultKey, 'download-revisions', values)
  }

  /** An autosave must not rewrite every other file's confirmation record. */
  async patch(changes: ReadonlyMap<string, SyncFileRevisionState | null>): Promise<void> {
    if (!changes.size) return
    const vaultKey = this.vaultKey
    if (hasIndexedDb()) {
      await usingIndexedDatabase(DATABASE, async database => {
        const transaction = database.transaction('download-revisions', 'readwrite')
        const store = transaction.objectStore('download-revisions')
        for (const [key, value] of changes) {
          if (value) store.put({ vaultKey, key, value } satisfies SyncStorageRecord)
          else store.delete([vaultKey, key])
        }
        await transactionComplete(transaction)
      })
    }
    const key = memoryKey(vaultKey, 'download-revisions')
    const next = memory.get(key) ?? new Map()
    for (const [path, state] of changes) {
      if (state) next.set(path, state)
      else next.delete(path)
    }
    memory.set(key, next)
  }
}

async function readRecords(
  vaultKey: string,
  storeName: SyncStoreName,
): Promise<Map<string, unknown>> {
  const fallback = new Map(memoryCollection(vaultKey, storeName))
  if (!hasIndexedDb()) return fallback
  try {
    return await usingIndexedDatabase(DATABASE, async (database) => {
      const transaction = database.transaction(storeName, 'readonly')
      const records = await requestResult(
        transaction.objectStore(storeName).index('vaultKey').getAll(vaultKey),
      ) as SyncStorageRecord[]
      await transactionComplete(transaction)
      return new Map(records.map((record) => [record.key, record.value]))
    })
  } catch {
    return fallback
  }
}

async function replaceRecords(
  vaultKey: string,
  storeName: SyncStoreName,
  values: ReadonlyMap<string, unknown>,
): Promise<void> {
  const next = new Map(values)
  memory.set(memoryKey(vaultKey, storeName), next)
  if (!hasIndexedDb()) return
  await usingIndexedDatabase(DATABASE, async (database) => {
    const transaction = database.transaction(storeName, 'readwrite')
    const store = transaction.objectStore(storeName)
    const existing = await requestResult(
      store.index('vaultKey').getAll(vaultKey),
    ) as SyncStorageRecord[]
    for (const record of existing) store.delete([vaultKey, record.key])
    for (const [key, value] of next) {
      store.put({ vaultKey, key, value } satisfies SyncStorageRecord)
    }
    await transactionComplete(transaction)
  })
}

function memoryCollection(
  vaultKey: string,
  storeName: SyncStoreName,
): Map<string, unknown> {
  return memory.get(memoryKey(vaultKey, storeName)) ?? new Map()
}

function memoryKey(vaultKey: string, storeName: SyncStoreName): string {
  return `${vaultKey}\0${storeName}`
}

function parseStoredConfig(value: unknown): SyncConfig {
  if (!isRecord(value)) return { provider: 'none' }
  if (value.provider === 'webdav') {
    return normalizeSyncConfig({
      provider: 'webdav',
      direct: value.direct === true,
      openList: value.openList === true,
      endpoint: stringValue(value.endpoint),
      rootPath: stringValue(value.rootPath),
      username: stringValue(value.username),
      secret: stringValue(value.secret),
      authMode: value.authMode === 'bearer' ? 'bearer' : 'basic',
    })
  }
  if (value.provider === 'github') {
    return normalizeSyncConfig({
      provider: 'github',
      owner: stringValue(value.owner),
      repository: stringValue(value.repository),
      branch: stringValue(value.branch) || 'main',
      rootPath: stringValue(value.rootPath),
      token: stringValue(value.token),
    })
  }
  return { provider: 'none' }
}

function isSyncFileRevisionState(
  value: unknown,
): value is SyncFileRevisionState {
  if (!isRecord(value)) return false
  return typeof value.path === 'string' &&
    typeof value.providerId === 'string' &&
    isNullableString(value.local) &&
    isNullableString(value.remote) &&
    typeof value.updatedAt === 'number' &&
    (value.base === null || (
      isRecord(value.base) &&
      isNullableString(value.base.local) &&
      isNullableString(value.base.remote)
    ))
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
