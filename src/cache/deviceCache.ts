const DB_NAME = 'cnote-device-cache'
// 开发阶段不迁移旧 schema：版本变化时重建当前设备缓存。
const DB_VERSION = 6

type StoreName =
  | 'metadata'
  | 'sync-bases'
  | 'sync-outbox'
  | 'operation-intents'
  | 'vault-records'
  | 'vault-state'

interface MetadataRecord {
  vaultKey: string
  contentHash: string
  value: unknown
}

interface SyncBaseRecord {
  vaultKey: string
  targetKey: string
  value: unknown
}

export interface DeviceSyncOutboxRecord {
  vaultKey: string
  path: string
  operation: 'set' | 'remove'
  localRevision: number
  changedAt: number
  recordHash?: string
}

interface OperationIntentRecord {
  vaultKey: string
  operationId: string
  value: unknown
}

export interface DeviceVaultRecord {
  vaultKey: string
  path: string
  value: unknown
}

interface DeviceVaultStateRecord {
  vaultKey: string
  value: unknown
}

export interface DeviceVaultRecordCommit {
  upserts: Array<{ path: string; value: unknown }>
  removes: string[]
  outbox: DeviceSyncOutboxRecord[]
  state?: unknown
}

const memoryMetadata = new Map<string, Map<string, unknown>>()
const memorySyncBases = new Map<string, unknown>()
const memorySyncOutbox = new Map<
  string,
  Map<string, DeviceSyncOutboxRecord>
>()
const memoryOperationIntents = new Map<string, Map<string, unknown>>()
const memoryVaultRecords = new Map<string, Map<string, unknown>>()
const memoryVaultStates = new Map<string, unknown>()

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const database = request.result
      for (const name of Array.from(database.objectStoreNames))
        database.deleteObjectStore(name)

      const metadata = database.createObjectStore('metadata', {
        keyPath: ['vaultKey', 'contentHash'],
      })
      metadata.createIndex('vaultKey', 'vaultKey')

      database.createObjectStore('sync-bases', {
        keyPath: ['vaultKey', 'targetKey'],
      })

      const outbox = database.createObjectStore('sync-outbox', {
        keyPath: ['vaultKey', 'path'],
      })
      outbox.createIndex('vaultKey', 'vaultKey')

      const intents = database.createObjectStore('operation-intents', {
        keyPath: ['vaultKey', 'operationId'],
      })
      intents.createIndex('vaultKey', 'vaultKey')

      const records = database.createObjectStore('vault-records', {
        keyPath: ['vaultKey', 'path'],
      })
      records.createIndex('vaultKey', 'vaultKey')

      database.createObjectStore('vault-state', { keyPath: 'vaultKey' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined'
}

async function withStore<T>(
  name: StoreName,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, resolve: (value: T) => void) => void,
): Promise<T> {
  const database = await openDatabase()
  return new Promise<T>((resolve, reject) => {
    let result: T
    const transaction = database.transaction(name, mode)
    const store = transaction.objectStore(name)
    run(store, (value) => {
      result = value
    })
    transaction.onerror = () => {
      database.close()
      reject(transaction.error)
    }
    transaction.onabort = () => {
      database.close()
      reject(transaction.error)
    }
    transaction.oncomplete = () => {
      database.close()
      resolve(result)
    }
  })
}

export async function readDeviceMetadata(
  vaultKey: string,
): Promise<unknown[]> {
  if (!hasIndexedDb())
    return [...(memoryMetadata.get(vaultKey)?.values() ?? [])]
  try {
    return await withStore<unknown[]>(
      'metadata',
      'readonly',
      (store, resolve) => {
        const request = store.index('vaultKey').getAll(vaultKey)
        request.onsuccess = () => {
          const records = request.result as MetadataRecord[]
          resolve(records.map((record) => record.value))
        }
      },
    )
  } catch {
    return [...(memoryMetadata.get(vaultKey)?.values() ?? [])]
  }
}

export async function replaceDeviceMetadata(
  vaultKey: string,
  values: readonly { contentHash: string }[],
): Promise<void> {
  const next = new Map(values.map((value) => [value.contentHash, value]))
  if (!hasIndexedDb()) {
    memoryMetadata.set(vaultKey, next)
    return
  }
  try {
    const database = await openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('metadata', 'readwrite')
      const store = transaction.objectStore('metadata')
      const request = store.index('vaultKey').getAll(vaultKey)
      request.onsuccess = () => {
        const existing = new Map(
          (request.result as MetadataRecord[])
            .map((record) => [record.contentHash, record.value]),
        )
        for (const contentHash of existing.keys()) {
          if (!next.has(contentHash))
            store.delete([vaultKey, contentHash])
        }
        for (const value of values) {
          if (equalValue(existing.get(value.contentHash), value)) continue
          store.put({
            vaultKey,
            contentHash: value.contentHash,
            value,
          } satisfies MetadataRecord)
        }
      }
      transaction.oncomplete = () => {
        database.close()
        resolve()
      }
      transaction.onerror = () => {
        database.close()
        reject(transaction.error)
      }
      transaction.onabort = () => {
        database.close()
        reject(transaction.error)
      }
    })
  } catch {
    memoryMetadata.set(vaultKey, next)
  }
}

export async function removeDeviceMetadata(
  vaultKey: string,
): Promise<void> {
  memoryMetadata.delete(vaultKey)
  if (!hasIndexedDb()) return
  const database = await openDatabase().catch(() => null)
  if (!database) return
  await new Promise<void>((resolve) => {
    const transaction = database.transaction('metadata', 'readwrite')
    const store = transaction.objectStore('metadata')
    const request = store.index('vaultKey').getAllKeys(vaultKey)
    request.onsuccess = () => {
      for (const key of request.result) store.delete(key)
    }
    transaction.oncomplete = () => {
      database.close()
      resolve()
    }
    transaction.onerror = () => resolve()
    transaction.onabort = () => resolve()
  })
}

export async function readDeviceSyncBase(
  vaultKey: string,
  targetKey: string,
): Promise<unknown | null> {
  const memoryKey = `${vaultKey}\0${targetKey}`
  if (!hasIndexedDb()) return memorySyncBases.get(memoryKey) ?? null
  try {
    return await withStore<unknown | null>(
      'sync-bases',
      'readonly',
      (store, resolve) => {
        const request = store.get([vaultKey, targetKey])
        request.onsuccess = () => {
          const record = request.result as SyncBaseRecord | undefined
          resolve(record?.value ?? null)
        }
      },
    )
  } catch {
    return memorySyncBases.get(memoryKey) ?? null
  }
}

export async function writeDeviceSyncBase(
  vaultKey: string,
  targetKey: string,
  value: unknown,
): Promise<void> {
  const memoryKey = `${vaultKey}\0${targetKey}`
  if (!hasIndexedDb()) {
    memorySyncBases.set(memoryKey, value)
    return
  }
  try {
    await withStore<void>('sync-bases', 'readwrite', (store, resolve) => {
      store.put({
        vaultKey,
        targetKey,
        value,
      } satisfies SyncBaseRecord)
      resolve()
    })
  } catch {
    memorySyncBases.set(memoryKey, value)
  }
}

export async function removeDeviceSyncBase(
  vaultKey: string,
  targetKey: string,
): Promise<void> {
  memorySyncBases.delete(`${vaultKey}\0${targetKey}`)
  if (!hasIndexedDb()) return
  await withStore<void>('sync-bases', 'readwrite', (store, resolve) => {
    store.delete([vaultKey, targetKey])
    resolve()
  }).catch(() => {})
}

export async function readDeviceSyncOutbox(
  vaultKey: string,
): Promise<DeviceSyncOutboxRecord[]> {
  if (!hasIndexedDb())
    return [...(memorySyncOutbox.get(vaultKey)?.values() ?? [])]
  try {
    return await withStore<DeviceSyncOutboxRecord[]>(
      'sync-outbox',
      'readwrite',
      (store, resolve) => {
        const records: DeviceSyncOutboxRecord[] = []
        const request = store.index('vaultKey').openCursor(vaultKey)
        request.onsuccess = () => {
          const cursor = request.result
          if (!cursor) {
            resolve(records)
            return
          }
          if (isDeviceSyncOutboxRecord(cursor.value))
            records.push(cursor.value)
          else cursor.delete()
          cursor.continue()
        }
      },
    )
  } catch {
    return [...(memorySyncOutbox.get(vaultKey)?.values() ?? [])]
  }
}

export async function upsertDeviceSyncOutbox(
  vaultKey: string,
  path: string,
  operation: DeviceSyncOutboxRecord['operation'],
): Promise<DeviceSyncOutboxRecord> {
  if (!hasIndexedDb()) {
    const records = memorySyncOutbox.get(vaultKey) ?? new Map()
    const previous = records.get(path)
    const record: DeviceSyncOutboxRecord = {
      vaultKey,
      path,
      operation,
      localRevision: (previous?.localRevision ?? 0) + 1,
      changedAt: Date.now(),
    }
    records.set(path, record)
    memorySyncOutbox.set(vaultKey, records)
    return record
  }
  const database = await openDatabase()
  return new Promise<DeviceSyncOutboxRecord>((resolve, reject) => {
    let next: DeviceSyncOutboxRecord | null = null
    const transaction = database.transaction('sync-outbox', 'readwrite')
    const store = transaction.objectStore('sync-outbox')
    const request = store.get([vaultKey, path])
    request.onsuccess = () => {
      const previous = isDeviceSyncOutboxRecord(request.result)
        ? request.result
        : null
      next = {
        vaultKey,
        path,
        operation,
        localRevision: (previous?.localRevision ?? 0) + 1,
        changedAt: Date.now(),
      }
      store.put(next)
    }
    transaction.oncomplete = () => {
      database.close()
      resolve(next!)
    }
    transaction.onerror = () => {
      database.close()
      reject(transaction.error)
    }
    transaction.onabort = () => {
      database.close()
      reject(transaction.error)
    }
  })
}

export async function acknowledgeDeviceSyncOutbox(
  vaultKey: string,
  published: readonly Pick<
    DeviceSyncOutboxRecord,
    'path' | 'localRevision'
  >[],
): Promise<void> {
  if (published.length === 0) return
  const revisions = new Map(
    published.map((record) => [record.path, record.localRevision]),
  )
  const memory = memorySyncOutbox.get(vaultKey)
  if (memory) {
    for (const [path, revision] of revisions) {
      if (memory.get(path)?.localRevision === revision) memory.delete(path)
    }
  }
  if (!hasIndexedDb()) return
  const database = await openDatabase().catch(() => null)
  if (!database) return
  await new Promise<void>((resolve) => {
    const transaction = database.transaction('sync-outbox', 'readwrite')
    const store = transaction.objectStore('sync-outbox')
    for (const [path, revision] of revisions) {
      const request = store.get([vaultKey, path])
      request.onsuccess = () => {
        if (
          isDeviceSyncOutboxRecord(request.result) &&
          request.result.localRevision === revision
        ) {
          store.delete([vaultKey, path])
        }
      }
    }
    transaction.oncomplete = () => {
      database.close()
      resolve()
    }
    transaction.onerror = () => {
      database.close()
      resolve()
    }
    transaction.onabort = () => {
      database.close()
      resolve()
    }
  })
}

export async function readDeviceOperationIntents(
  vaultKey: string,
): Promise<unknown[]> {
  if (!hasIndexedDb())
    return [...(memoryOperationIntents.get(vaultKey)?.values() ?? [])]
  try {
    return await withStore<unknown[]>(
      'operation-intents',
      'readonly',
      (store, resolve) => {
        const request = store.index('vaultKey').getAll(vaultKey)
        request.onsuccess = () => {
          resolve(
            (request.result as OperationIntentRecord[])
              .map((record) => record.value),
          )
        }
      },
    )
  } catch {
    return [...(memoryOperationIntents.get(vaultKey)?.values() ?? [])]
  }
}

export async function writeDeviceOperationIntent(
  vaultKey: string,
  operationId: string,
  value: unknown,
): Promise<void> {
  const memory = memoryOperationIntents.get(vaultKey) ?? new Map()
  memory.set(operationId, value)
  memoryOperationIntents.set(vaultKey, memory)
  if (!hasIndexedDb()) return
  await withStore<void>(
    'operation-intents',
    'readwrite',
    (store, resolve) => {
      store.put({
        vaultKey,
        operationId,
        value,
      } satisfies OperationIntentRecord)
      resolve()
    },
  )
}

export async function removeDeviceOperationIntent(
  vaultKey: string,
  operationId: string,
): Promise<void> {
  memoryOperationIntents.get(vaultKey)?.delete(operationId)
  if (!hasIndexedDb()) return
  await withStore<void>(
    'operation-intents',
    'readwrite',
    (store, resolve) => {
      store.delete([vaultKey, operationId])
      resolve()
    },
  ).catch(() => {})
}

export async function readDeviceVaultRecords(
  vaultKey: string,
): Promise<unknown[]> {
  if (!hasIndexedDb())
    return [...(memoryVaultRecords.get(vaultKey)?.values() ?? [])]
  try {
    return await withStore<unknown[]>(
      'vault-records',
      'readonly',
      (store, resolve) => {
        const request = store.index('vaultKey').getAll(vaultKey)
        request.onsuccess = () => resolve(
          (request.result as DeviceVaultRecord[]).map((record) => record.value),
        )
      },
    )
  } catch {
    return [...(memoryVaultRecords.get(vaultKey)?.values() ?? [])]
  }
}

export async function readDeviceVaultState(
  vaultKey: string,
): Promise<unknown | null> {
  if (!hasIndexedDb()) return memoryVaultStates.get(vaultKey) ?? null
  try {
    return await withStore<unknown | null>(
      'vault-state',
      'readonly',
      (store, resolve) => {
        const request = store.get(vaultKey)
        request.onsuccess = () => resolve(
          (request.result as DeviceVaultStateRecord | undefined)?.value ?? null,
        )
      },
    )
  } catch {
    return memoryVaultStates.get(vaultKey) ?? null
  }
}

/** Atomically commits path records and the coalesced export journal. */
export async function commitDeviceVaultRecords(
  vaultKey: string,
  commit: DeviceVaultRecordCommit,
): Promise<void> {
  const records = memoryVaultRecords.get(vaultKey) ?? new Map<string, unknown>()
  const outbox = memorySyncOutbox.get(vaultKey) ?? new Map()
  for (const path of commit.removes) records.delete(path)
  for (const record of commit.upserts) records.set(record.path, record.value)
  for (const record of commit.outbox) outbox.set(record.path, record)
  memoryVaultRecords.set(vaultKey, records)
  memorySyncOutbox.set(vaultKey, outbox)
  if (commit.state !== undefined) memoryVaultStates.set(vaultKey, commit.state)
  if (!hasIndexedDb()) return

  const database = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const names: StoreName[] = ['vault-records', 'sync-outbox']
    if (commit.state !== undefined) names.push('vault-state')
    const transaction = database.transaction(names, 'readwrite')
    const recordStore = transaction.objectStore('vault-records')
    const outboxStore = transaction.objectStore('sync-outbox')
    for (const path of commit.removes)
      recordStore.delete([vaultKey, path])
    for (const record of commit.upserts)
      recordStore.put({ vaultKey, ...record } satisfies DeviceVaultRecord)
    for (const record of commit.outbox) outboxStore.put(record)
    if (commit.state !== undefined) {
      transaction.objectStore('vault-state').put({
        vaultKey,
        value: commit.state,
      } satisfies DeviceVaultStateRecord)
    }
    transaction.oncomplete = () => {
      database.close()
      resolve()
    }
    transaction.onerror = () => {
      database.close()
      reject(transaction.error)
    }
    transaction.onabort = () => {
      database.close()
      reject(transaction.error)
    }
  })
}

export async function replaceDeviceVaultRecords(
  vaultKey: string,
  values: readonly { path: string }[],
  state: unknown,
): Promise<void> {
  const current = await readDeviceVaultRecords(vaultKey)
  const currentPaths = current
    .filter(isRecord)
    .map((value) => value.path)
    .filter((path): path is string => typeof path === 'string')
  const nextPaths = new Set(values.map((value) => value.path))
  await commitDeviceVaultRecords(vaultKey, {
    upserts: values.map((value) => ({ path: value.path, value })),
    removes: currentPaths.filter((path) => !nextPaths.has(path)),
    outbox: [],
    state,
  })
}

export async function writeDeviceVaultState(
  vaultKey: string,
  state: unknown,
): Promise<void> {
  await commitDeviceVaultRecords(vaultKey, {
    upserts: [],
    removes: [],
    outbox: [],
    state,
  })
}

function equalValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function isDeviceSyncOutboxRecord(
  value: unknown,
): value is DeviceSyncOutboxRecord {
  return (
    isRecord(value) &&
    typeof value.vaultKey === 'string' &&
    typeof value.path === 'string' &&
    (value.operation === 'set' || value.operation === 'remove') &&
    Number.isInteger(value.localRevision) &&
    (value.localRevision as number) > 0 &&
    typeof value.changedAt === 'number'
    && (value.recordHash === undefined ||
      (typeof value.recordHash === 'string' && /^[a-f0-9]{64}$/.test(value.recordHash)))
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
