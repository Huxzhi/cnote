const DB_NAME = 'cnote-device-cache'
const DB_VERSION = 2

type StoreName = 'vault-index' | 'metadata' | 'sync-bases'

interface VaultIndexRecord {
  vaultKey: string
  path: string
  value: unknown
}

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

const memoryVaultIndexes = new Map<string, unknown>()
const memoryMetadata = new Map<string, Map<string, unknown>>()
const memorySyncBases = new Map<string, unknown>()

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = (event) => {
      const database = request.result
      if ((event as IDBVersionChangeEvent).oldVersion < 2 &&
        database.objectStoreNames.contains('vault-index'))
        database.deleteObjectStore('vault-index')
      if (!database.objectStoreNames.contains('vault-index')) {
        const store = database.createObjectStore('vault-index', {
          keyPath: ['vaultKey', 'path'],
        })
        store.createIndex('vaultKey', 'vaultKey')
      }
      if (!database.objectStoreNames.contains('metadata')) {
        const store = database.createObjectStore('metadata', {
          keyPath: ['vaultKey', 'contentHash'],
        })
        store.createIndex('vaultKey', 'vaultKey')
      }
      if (!database.objectStoreNames.contains('sync-bases'))
        database.createObjectStore('sync-bases', {
          keyPath: ['vaultKey', 'targetKey'],
        })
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

export async function readDeviceVaultIndex(
  vaultKey: string,
): Promise<unknown | null> {
  if (!hasIndexedDb())
    return memoryVaultIndexes.get(vaultKey) ?? null
  try {
    return await withStore<unknown | null>(
      'vault-index',
      'readonly',
      (store, resolve) => {
        const request = store.index('vaultKey').getAll(vaultKey)
        request.onsuccess = () => {
          const records = request.result as VaultIndexRecord[]
          if (records.length === 0) {
            resolve(null)
            return
          }
          const state = records.find((record) => record.path === '')
          const portableHeadHash = isRecord(state?.value)
            ? state.value.portableHeadHash
            : undefined
          resolve({
            entries: records
              .filter((record) => record.path !== '')
              .map((record) => record.value),
            ...(typeof portableHeadHash === 'string'
              ? { portableHeadHash }
              : {}),
          })
        }
      },
    )
  } catch {
    return memoryVaultIndexes.get(vaultKey) ?? null
  }
}

export async function writeDeviceVaultIndex(
  vaultKey: string,
  snapshot: unknown,
): Promise<void> {
  if (!hasIndexedDb()) {
    memoryVaultIndexes.set(vaultKey, snapshot)
    return
  }
  try {
    const parsed = snapshot as {
      entries: Array<{ path: string }>
      portableHeadHash?: string
    }
    const database = await openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('vault-index', 'readwrite')
      const store = transaction.objectStore('vault-index')
      const request = store.index('vaultKey').getAll(vaultKey)
      request.onsuccess = () => {
        const existing = new Map(
          (request.result as VaultIndexRecord[])
            .map((record) => [record.path, record.value]),
        )
        const next = new Map<string, unknown>(
          parsed.entries.map((entry) => [entry.path, entry]),
        )
        next.set('', {
          ...(parsed.portableHeadHash
            ? { portableHeadHash: parsed.portableHeadHash }
            : {}),
        })
        for (const path of existing.keys()) {
          if (!next.has(path)) store.delete([vaultKey, path])
        }
        for (const [path, value] of next) {
          if (equalValue(existing.get(path), value)) continue
          store.put({ vaultKey, path, value } satisfies VaultIndexRecord)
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
    memoryVaultIndexes.set(vaultKey, snapshot)
  }
}

export async function removeDeviceVaultIndex(
  vaultKey: string,
): Promise<void> {
  memoryVaultIndexes.delete(vaultKey)
  if (!hasIndexedDb()) return
  const database = await openDatabase().catch(() => null)
  if (!database) return
  await new Promise<void>((resolve) => {
    const transaction = database.transaction('vault-index', 'readwrite')
    const store = transaction.objectStore('vault-index')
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

function equalValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
