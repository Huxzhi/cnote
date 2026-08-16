// Central IndexedDB store for database entries and their export journal.
const DB_NAME = 'cnote-device-cache'
const DB_VERSION = 11

type StoreName =
  | 'database-entries'
  | 'database-changes'
  | 'sync-bases'
  | 'sync-outbox'
  | 'operation-intents'
  | 'vault-state'

interface DeviceEntryRecord {
  vaultKey: string
  collection: string
  key: string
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
}

/** Local IndexedDB -> Vault archive journal record. */
export interface DeviceEntryChange {
  vaultKey: string
  collection: string
  key: string
  operation: 'set' | 'remove'
  localRevision: number
  changedAt: number
}

interface OperationIntentRecord {
  vaultKey: string
  operationId: string
  value: unknown
}

interface DeviceVaultStateRecord {
  vaultKey: string
  value: unknown
}

export interface DeviceEntryWriteOptions {
  journal?: boolean
  state?: unknown
}

const memoryEntries = new Map<string, Map<string, Map<string, unknown>>>()
const memorySyncBases = new Map<string, unknown>()
const memorySyncOutbox = new Map<
  string,
  Map<string, DeviceSyncOutboxRecord>
>()
const memoryEntryChanges = new Map<
  string,
  Map<string, DeviceEntryChange>
>()
const memoryOperationIntents = new Map<string, Map<string, unknown>>()
const memoryVaultStates = new Map<string, unknown>()

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains('database-entries')) {
        const entries = database.createObjectStore('database-entries', {
          keyPath: ['vaultKey', 'collection', 'key'],
        })
        entries.createIndex('vaultKey', 'vaultKey')
      }
      if (!database.objectStoreNames.contains('database-changes')) {
        const changes = database.createObjectStore('database-changes', {
          keyPath: ['vaultKey', 'collection', 'key'],
        })
        changes.createIndex('vaultKey', 'vaultKey')
      }
      if (!database.objectStoreNames.contains('sync-bases')) {
        database.createObjectStore('sync-bases', {
          keyPath: ['vaultKey', 'targetKey'],
        })
      }
      if (!database.objectStoreNames.contains('sync-outbox')) {
        const outbox = database.createObjectStore('sync-outbox', {
          keyPath: ['vaultKey', 'path'],
        })
        outbox.createIndex('vaultKey', 'vaultKey')
      }
      if (!database.objectStoreNames.contains('operation-intents')) {
        const intents = database.createObjectStore('operation-intents', {
          keyPath: ['vaultKey', 'operationId'],
        })
        intents.createIndex('vaultKey', 'vaultKey')
      }
      if (!database.objectStoreNames.contains('vault-state'))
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

/** Generic named-Map database used by Vault-owned collection adapters. */
export class IndexedEntryDatabase {
  readonly key: string

  constructor(key: string) {
    if (!key) throw new Error('Database key must be a non-empty string')
    this.key = key
  }

  read<T = unknown>(name: string): Promise<Map<string, T>> {
    return readDeviceEntries<T>(this.key, name)
  }

  save<T>(
    name: string,
    entries: ReadonlyMap<string, T>,
    options: DeviceEntryWriteOptions = {},
  ): Promise<void> {
    return replaceDeviceEntries(this.key, name, entries, options)
  }

  remove(name: string): Promise<void> {
    return removeDeviceEntries(this.key, name)
  }

  changes(): Promise<DeviceEntryChange[]> {
    return readDeviceEntryChanges(this.key)
  }

  acknowledge(
    changes: readonly Pick<
      DeviceEntryChange,
      'collection' | 'key' | 'localRevision'
    >[],
  ): Promise<void> {
    return acknowledgeDeviceEntryChanges(this.key, changes)
  }

  readState(): Promise<unknown | null> {
    return readDeviceVaultState(this.key)
  }

  writeState(state: unknown): Promise<void> {
    return writeDeviceVaultState(this.key, state)
  }
}

/** Reads one named dataset as a key/value map. */
export async function readDeviceEntries<T = unknown>(
  vaultKey: string,
  collection: string,
): Promise<Map<string, T>> {
  assertCollectionName(collection)
  const memory = memoryCollection(vaultKey, collection)
  if (!hasIndexedDb()) return new Map(memory as Map<string, T>)
  try {
    return await withStore<Map<string, T>>(
      'database-entries',
      'readonly',
      (store, resolve) => {
        const request = store.index('vaultKey').getAll(vaultKey)
        request.onsuccess = () => resolve(new Map(
          (request.result as DeviceEntryRecord[])
            .filter((record) => record.collection === collection)
            .map((record) => [record.key, record.value as T]),
        ))
      },
    )
  } catch {
    return new Map(memory as Map<string, T>)
  }
}

/**
 * Replaces one named map. Changed keys and their revisions are journaled in
 * the same IndexedDB transaction unless this is an import/recovery write.
 */
export async function replaceDeviceEntries<T>(
  vaultKey: string,
  collection: string,
  values: ReadonlyMap<string, T>,
  options: DeviceEntryWriteOptions = {},
): Promise<void> {
  assertCollectionName(collection)
  for (const key of values.keys()) assertEntryKey(key)
  const journal = options.journal !== false
  const next = new Map<string, unknown>(values)
  const previousMemory = memoryCollection(vaultKey, collection)
  if (journal) {
    for (const key of previousMemory.keys()) {
      if (!next.has(key))
        upsertMemoryArchiveChange(vaultKey, collection, key, 'remove')
    }
    for (const [key, value] of next) {
      if (!equalValue(previousMemory.get(key), value))
        upsertMemoryArchiveChange(vaultKey, collection, key, 'set')
    }
  }
  setMemoryCollection(vaultKey, collection, next)
  if (options.state !== undefined) memoryVaultStates.set(vaultKey, options.state)
  if (!hasIndexedDb()) return
  try {
    const database = await openDatabase()
    await new Promise<void>((resolve, reject) => {
      const stores: StoreName[] = ['database-entries']
      if (journal) stores.push('database-changes')
      if (options.state !== undefined) stores.push('vault-state')
      const transaction = database.transaction(stores, 'readwrite')
      const store = transaction.objectStore('database-entries')
      const changes = journal
        ? transaction.objectStore('database-changes')
        : null
      const request = store.index('vaultKey').getAll(vaultKey)
      request.onsuccess = () => {
        const existing = new Map(
          (request.result as DeviceEntryRecord[])
            .filter((record) => record.collection === collection)
            .map((record) => [record.key, record.value]),
        )
        for (const key of existing.keys()) {
          if (!next.has(key)) {
            store.delete([vaultKey, collection, key])
            if (changes)
              upsertArchiveChange(changes, vaultKey, collection, key, 'remove')
          }
        }
        for (const [key, value] of next) {
          if (equalValue(existing.get(key), value)) continue
          store.put({
            vaultKey,
            collection,
            key,
            value,
          } satisfies DeviceEntryRecord)
          if (changes)
            upsertArchiveChange(changes, vaultKey, collection, key, 'set')
        }
        if (options.state !== undefined)
          transaction.objectStore('vault-state').put({
            vaultKey,
            value: options.state,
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
  } catch {
    // The in-memory mirror remains the recovery fallback.
  }
}

export async function removeDeviceEntries(
  vaultKey: string,
  collection: string,
): Promise<void> {
  await replaceDeviceEntries(vaultKey, collection, new Map(), {
    journal: false,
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

export async function readDeviceEntryChanges(
  vaultKey: string,
): Promise<DeviceEntryChange[]> {
  if (!hasIndexedDb())
    return sortEntryChanges([
      ...(memoryEntryChanges.get(vaultKey)?.values() ?? []),
    ])
  try {
    return await withStore<DeviceEntryChange[]>(
      'database-changes',
      'readwrite',
      (store, resolve) => {
        const records: DeviceEntryChange[] = []
        const request = store.index('vaultKey').openCursor(vaultKey)
        request.onsuccess = () => {
          const cursor = request.result
          if (!cursor) {
            resolve(sortEntryChanges(records))
            return
          }
          if (isDeviceEntryChange(cursor.value))
            records.push(cursor.value)
          else cursor.delete()
          cursor.continue()
        }
      },
    )
  } catch {
    return sortEntryChanges([
      ...(memoryEntryChanges.get(vaultKey)?.values() ?? []),
    ])
  }
}

export async function acknowledgeDeviceEntryChanges(
  vaultKey: string,
  published: readonly Pick<
    DeviceEntryChange,
    'collection' | 'key' | 'localRevision'
  >[],
): Promise<void> {
  if (published.length === 0) return
  const memory = memoryEntryChanges.get(vaultKey)
  if (memory) {
    for (const record of published) {
      const memoryKey = archiveChangeKey(record.collection, record.key)
      if (memory.get(memoryKey)?.localRevision === record.localRevision)
        memory.delete(memoryKey)
    }
  }
  if (!hasIndexedDb()) return
  const database = await openDatabase().catch(() => null)
  if (!database) return
  await new Promise<void>((resolve) => {
    const transaction = database.transaction('database-changes', 'readwrite')
    const store = transaction.objectStore('database-changes')
    for (const record of published) {
      const key = [vaultKey, record.collection, record.key]
      const request = store.get(key)
      request.onsuccess = () => {
        if (
          isDeviceEntryChange(request.result) &&
          request.result.localRevision === record.localRevision
        ) store.delete(key)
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

export async function writeDeviceVaultState(
  vaultKey: string,
  state: unknown,
): Promise<void> {
  memoryVaultStates.set(vaultKey, state)
  if (!hasIndexedDb()) return
  await withStore<void>('vault-state', 'readwrite', (store, resolve) => {
    store.put({ vaultKey, value: state } satisfies DeviceVaultStateRecord)
    resolve()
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
  )
}

function isDeviceEntryChange(
  value: unknown,
): value is DeviceEntryChange {
  return isRecord(value) &&
    typeof value.vaultKey === 'string' &&
    typeof value.collection === 'string' && value.collection !== '' &&
    typeof value.key === 'string' && value.key !== '' &&
    (value.operation === 'set' || value.operation === 'remove') &&
    Number.isInteger(value.localRevision) &&
    (value.localRevision as number) > 0 &&
    typeof value.changedAt === 'number'
}

function archiveChangeKey(
  collection: string,
  key: string,
): string {
  return `${collection}\0${key}`
}

function sortEntryChanges(values: DeviceEntryChange[]): DeviceEntryChange[] {
  return values.sort((left, right) =>
    left.collection.localeCompare(right.collection) ||
    left.key.localeCompare(right.key)
  )
}

function upsertMemoryArchiveChange(
  vaultKey: string,
  collection: string,
  key: string,
  operation: DeviceEntryChange['operation'],
): void {
  const records = memoryEntryChanges.get(vaultKey) ?? new Map()
  const memoryKey = archiveChangeKey(collection, key)
  const previous = records.get(memoryKey)
  records.set(memoryKey, {
    vaultKey,
    collection,
    key,
    operation,
    localRevision: (previous?.localRevision ?? 0) + 1,
    changedAt: Date.now(),
  })
  memoryEntryChanges.set(vaultKey, records)
}

function upsertArchiveChange(
  store: IDBObjectStore,
  vaultKey: string,
  collection: string,
  key: string,
  operation: DeviceEntryChange['operation'],
): void {
  const request = store.get([vaultKey, collection, key])
  request.onsuccess = () => {
    const previous = isDeviceEntryChange(request.result)
      ? request.result
      : null
    store.put({
      vaultKey,
      collection,
      key,
      operation,
      localRevision: (previous?.localRevision ?? 0) + 1,
      changedAt: Date.now(),
    } satisfies DeviceEntryChange)
  }
}

function memoryCollection(
  vaultKey: string,
  collection: string,
): Map<string, unknown> {
  return memoryEntries.get(vaultKey)?.get(collection) ?? new Map()
}

function setMemoryCollection(
  vaultKey: string,
  collection: string,
  values: Map<string, unknown>,
): void {
  const collections = memoryEntries.get(vaultKey) ?? new Map()
  collections.set(collection, values)
  memoryEntries.set(vaultKey, collections)
}

function assertCollectionName(value: string): void {
  if (!value || value.includes('\0'))
    throw new Error('Database collection name must be a non-empty string')
}

function assertEntryKey(value: string): void {
  if (!value || value.includes('\0'))
    throw new Error('Database entry key must be a non-empty string')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
