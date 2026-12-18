import {
  hasIndexedDb,
  requestResult,
  transactionComplete,
  usingIndexedDatabase,
  type IndexedDatabaseDefinition,
} from '../../lib/db/indexedDb.ts'

const DATABASE: IndexedDatabaseDefinition = {
  name: 'cnote-opfs-state',
  version: 2,
  upgrade(database) {
    if (!database.objectStoreNames.contains('operation-intents')) {
      const store = database.createObjectStore('operation-intents', {
        keyPath: ['vaultKey', 'operationId'],
      })
      store.createIndex('vaultKey', 'vaultKey')
    }
    if (!database.objectStoreNames.contains('pending-file-changes')) {
      const store = database.createObjectStore('pending-file-changes', {
        keyPath: ['vaultKey', 'path'],
      })
      store.createIndex('vaultKey', 'vaultKey')
    }
    if (!database.objectStoreNames.contains('pending-archive-changes')) {
      const store = database.createObjectStore('pending-archive-changes', {
        keyPath: ['vaultKey', 'root'],
      })
      store.createIndex('vaultKey', 'vaultKey')
    }
    if (!database.objectStoreNames.contains('remote-file-catalogs')) {
      database.createObjectStore('remote-file-catalogs', {
        keyPath: 'vaultKey',
      })
    }
  },
}

interface OperationIntentRecord {
  vaultKey: string
  operationId: string
  value: unknown
}

export interface PendingFileChange {
  vaultKey: string
  /** Only deletions made while connected may be propagated to that destination. */
  destination?: string
  path: string
  operation: 'set' | 'remove'
  localRevision: number
  changedAt: number
}

export interface PendingArchiveChange {
  vaultKey: string
  root: string
  headHash: string
  generation: number
  localRevision: number
  changedAt: number
}

export interface PersistedRemoteFileEntry {
  folder?: boolean
  path: string
  size: number
  revision: string
}

export interface RemoteFileCatalog {
  vaultKey: string
  providerId: string
  entries: PersistedRemoteFileEntry[]
  updatedAt: number
}

const memoryIntents = new Map<string, Map<string, unknown>>()
const memoryChanges = new Map<string, Map<string, PendingFileChange>>()
const memoryArchiveChanges = new Map<
  string,
  Map<string, PendingArchiveChange>
>()
const memoryRemoteCatalogs = new Map<string, RemoteFileCatalog>()

export async function readOperationIntents(
  vaultKey: string,
): Promise<unknown[]> {
  if (!hasIndexedDb()) return [...intentMemory(vaultKey).values()]
  try {
    return await usingIndexedDatabase(DATABASE, async (database) => {
      const transaction = database.transaction('operation-intents', 'readonly')
      const records = await requestResult(
        transaction.objectStore('operation-intents').index('vaultKey')
          .getAll(vaultKey),
      ) as OperationIntentRecord[]
      await transactionComplete(transaction)
      return records.map((record) => record.value)
    })
  } catch {
    return [...intentMemory(vaultKey).values()]
  }
}

export async function writeOperationIntent(
  vaultKey: string,
  operationId: string,
  value: unknown,
): Promise<void> {
  intentMemory(vaultKey).set(operationId, value)
  if (!hasIndexedDb()) return
  await usingIndexedDatabase(DATABASE, async (database) => {
    const transaction = database.transaction('operation-intents', 'readwrite')
    transaction.objectStore('operation-intents').put({
      vaultKey,
      operationId,
      value,
    } satisfies OperationIntentRecord)
    await transactionComplete(transaction)
  })
}

export async function removeOperationIntent(
  vaultKey: string,
  operationId: string,
): Promise<void> {
  intentMemory(vaultKey).delete(operationId)
  if (!hasIndexedDb()) return
  await usingIndexedDatabase(DATABASE, async (database) => {
    const transaction = database.transaction('operation-intents', 'readwrite')
    transaction.objectStore('operation-intents').delete([vaultKey, operationId])
    await transactionComplete(transaction)
  }).catch(() => {})
}

/** Reads durable OPFS edits that a sync uploader may publish later. */
export async function readPendingFileChanges(
  vaultKey: string,
  strict = false,
): Promise<PendingFileChange[]> {
  if (!hasIndexedDb()) return [...changeMemory(vaultKey).values()]
  try {
    return await usingIndexedDatabase(DATABASE, async (database) => {
      const transaction = database.transaction(
        'pending-file-changes',
        'readonly',
      )
      const values = await requestResult(
        transaction.objectStore('pending-file-changes').index('vaultKey')
          .getAll(vaultKey),
      ) as unknown[]
      await transactionComplete(transaction)
      return values.filter(isPendingFileChange)
    })
  } catch (error) {
    if (strict) throw error
    return [...changeMemory(vaultKey).values()]
  }
}

export async function recordPendingFileChange(
  vaultKey: string,
  path: string,
  operation: PendingFileChange['operation'],
  destination?: string,
): Promise<PendingFileChange> {
  const memory = changeMemory(vaultKey)
  const fallback: PendingFileChange = {
    ...(destination ? { destination } : {}),
    vaultKey,
    path,
    operation,
    localRevision: (memory.get(path)?.localRevision ?? 0) + 1,
    changedAt: Date.now(),
  }
  if (!hasIndexedDb()) {
    memory.set(path, fallback)
    return fallback
  }
  // A failed journal commit must leave the OPFS recovery intent intact.
  const stored = await usingIndexedDatabase(DATABASE, async (database) => {
    const transaction = database.transaction('pending-file-changes', 'readwrite')
    const store = transaction.objectStore('pending-file-changes')
    const previous = await requestResult(store.get([vaultKey, path]))
    const next: PendingFileChange = {
      ...fallback,
      localRevision: isPendingFileChange(previous) ? previous.localRevision + 1 : 1,
    }
    store.put(next)
    await transactionComplete(transaction)
    return next
  })
  memory.set(path, stored)
  return stored
}

export async function acknowledgePendingFileChanges(
  vaultKey: string,
  published: readonly Pick<PendingFileChange, 'path' | 'localRevision'>[],
): Promise<void> {
  if (published.length === 0) return
  const memory = changeMemory(vaultKey)
  for (const record of published) {
    if (memory.get(record.path)?.localRevision === record.localRevision)
      memory.delete(record.path)
  }
  if (!hasIndexedDb()) return
  await usingIndexedDatabase(DATABASE, async (database) => {
    const transaction = database.transaction(
      'pending-file-changes',
      'readwrite',
    )
    const store = transaction.objectStore('pending-file-changes')
    for (const record of published) {
      const request = store.get([vaultKey, record.path])
      request.onsuccess = () => {
        if (
          isPendingFileChange(request.result) &&
          request.result.localRevision === record.localRevision
        ) store.delete([vaultKey, record.path])
      }
    }
    await transactionComplete(transaction)
  })
}

export async function readPendingArchiveChanges(
  vaultKey: string,
): Promise<PendingArchiveChange[]> {
  if (!hasIndexedDb()) return [...archiveChangeMemory(vaultKey).values()]
  try {
    return await usingIndexedDatabase(DATABASE, async (database) => {
      const transaction = database.transaction(
        'pending-archive-changes',
        'readonly',
      )
      const values = await requestResult(
        transaction.objectStore('pending-archive-changes').index('vaultKey')
          .getAll(vaultKey),
      ) as unknown[]
      await transactionComplete(transaction)
      return values.filter(isPendingArchiveChange)
    })
  } catch {
    return [...archiveChangeMemory(vaultKey).values()]
  }
}

export async function recordPendingArchiveChange(
  vaultKey: string,
  root: string,
  headHash: string,
  generation: number,
): Promise<PendingArchiveChange> {
  const memory = archiveChangeMemory(vaultKey)
  const fallback: PendingArchiveChange = {
    vaultKey,
    root,
    headHash,
    generation,
    localRevision: (memory.get(root)?.localRevision ?? 0) + 1,
    changedAt: Date.now(),
  }
  memory.set(root, fallback)
  if (!hasIndexedDb()) return fallback
  try {
    const stored = await usingIndexedDatabase(DATABASE, async (database) => {
      const transaction = database.transaction(
        'pending-archive-changes',
        'readwrite',
      )
      const store = transaction.objectStore('pending-archive-changes')
      const previous = await requestResult(store.get([vaultKey, root]))
      const next: PendingArchiveChange = {
        ...fallback,
        localRevision: isPendingArchiveChange(previous)
          ? previous.localRevision + 1
          : 1,
      }
      store.put(next)
      await transactionComplete(transaction)
      return next
    })
    memory.set(root, stored)
    return stored
  } catch {
    return fallback
  }
}

export async function acknowledgePendingArchiveChanges(
  vaultKey: string,
  published: readonly Pick<PendingArchiveChange, 'root' | 'localRevision'>[],
): Promise<void> {
  if (published.length === 0) return
  const memory = archiveChangeMemory(vaultKey)
  for (const record of published) {
    if (memory.get(record.root)?.localRevision === record.localRevision)
      memory.delete(record.root)
  }
  if (!hasIndexedDb()) return
  await usingIndexedDatabase(DATABASE, async (database) => {
    const transaction = database.transaction(
      'pending-archive-changes',
      'readwrite',
    )
    const store = transaction.objectStore('pending-archive-changes')
    for (const record of published) {
      const request = store.get([vaultKey, record.root])
      request.onsuccess = () => {
        if (
          isPendingArchiveChange(request.result) &&
          request.result.localRevision === record.localRevision
        ) store.delete([vaultKey, record.root])
      }
    }
    await transactionComplete(transaction)
  }).catch(() => {})
}

export async function readRemoteFileCatalog(
  vaultKey: string,
): Promise<RemoteFileCatalog | null> {
  const fallback = memoryRemoteCatalogs.get(vaultKey) ?? null
  if (!hasIndexedDb()) return fallback
  try {
    return await usingIndexedDatabase(DATABASE, async (database) => {
      const transaction = database.transaction('remote-file-catalogs', 'readonly')
      const value = await requestResult(
        transaction.objectStore('remote-file-catalogs').get(vaultKey),
      )
      await transactionComplete(transaction)
      return isRemoteFileCatalog(value) ? value : null
    })
  } catch {
    return fallback
  }
}

export async function writeRemoteFileCatalog(
  vaultKey: string,
  providerId: string,
  entries: readonly PersistedRemoteFileEntry[],
): Promise<void> {
  const catalog: RemoteFileCatalog = {
    vaultKey,
    providerId,
    entries: entries.map((entry) => ({ ...entry })),
    updatedAt: Date.now(),
  }
  memoryRemoteCatalogs.set(vaultKey, catalog)
  if (!hasIndexedDb()) return
  await usingIndexedDatabase(DATABASE, async (database) => {
    const transaction = database.transaction('remote-file-catalogs', 'readwrite')
    transaction.objectStore('remote-file-catalogs').put(catalog)
    await transactionComplete(transaction)
  })
}

function intentMemory(vaultKey: string): Map<string, unknown> {
  const values = memoryIntents.get(vaultKey) ?? new Map()
  memoryIntents.set(vaultKey, values)
  return values
}

function changeMemory(vaultKey: string): Map<string, PendingFileChange> {
  const values = memoryChanges.get(vaultKey) ?? new Map()
  memoryChanges.set(vaultKey, values)
  return values
}

function archiveChangeMemory(
  vaultKey: string,
): Map<string, PendingArchiveChange> {
  const values = memoryArchiveChanges.get(vaultKey) ?? new Map()
  memoryArchiveChanges.set(vaultKey, values)
  return values
}

function isPendingFileChange(value: unknown): value is PendingFileChange {
  return isRecord(value) &&
    typeof value.vaultKey === 'string' &&
    typeof value.path === 'string' &&
    (value.operation === 'set' || value.operation === 'remove') &&
    Number.isInteger(value.localRevision) &&
    (value.localRevision as number) > 0 &&
    typeof value.changedAt === 'number'
}

function isPendingArchiveChange(
  value: unknown,
): value is PendingArchiveChange {
  return isRecord(value) &&
    typeof value.vaultKey === 'string' &&
    typeof value.root === 'string' &&
    typeof value.headHash === 'string' &&
    Number.isInteger(value.generation) &&
    (value.generation as number) > 0 &&
    Number.isInteger(value.localRevision) &&
    (value.localRevision as number) > 0 &&
    typeof value.changedAt === 'number'
}

function isRemoteFileCatalog(value: unknown): value is RemoteFileCatalog {
  return isRecord(value) &&
    typeof value.vaultKey === 'string' &&
    typeof value.providerId === 'string' &&
    typeof value.updatedAt === 'number' &&
    Array.isArray(value.entries) &&
    value.entries.every((entry) =>
      isRecord(entry) &&
      typeof entry.path === 'string' &&
      typeof entry.size === 'number' &&
      typeof entry.revision === 'string')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
