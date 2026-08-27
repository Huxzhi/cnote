import {
  hasIndexedDb,
  requestResult,
  transactionComplete,
  usingIndexedDatabase,
  type IndexedDatabaseDefinition,
} from '../../lib/db/indexedDb.ts'

const DATABASE: IndexedDatabaseDefinition = {
  name: 'cnote-opfs-state',
  version: 1,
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
  },
}

interface OperationIntentRecord {
  vaultKey: string
  operationId: string
  value: unknown
}

export interface PendingFileChange {
  vaultKey: string
  path: string
  operation: 'set' | 'remove'
  localRevision: number
  changedAt: number
}

const memoryIntents = new Map<string, Map<string, unknown>>()
const memoryChanges = new Map<string, Map<string, PendingFileChange>>()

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
  } catch {
    return [...changeMemory(vaultKey).values()]
  }
}

export async function recordPendingFileChange(
  vaultKey: string,
  path: string,
  operation: PendingFileChange['operation'],
): Promise<PendingFileChange> {
  const memory = changeMemory(vaultKey)
  const fallback: PendingFileChange = {
    vaultKey,
    path,
    operation,
    localRevision: (memory.get(path)?.localRevision ?? 0) + 1,
    changedAt: Date.now(),
  }
  memory.set(path, fallback)
  if (!hasIndexedDb()) return fallback
  try {
    const stored = await usingIndexedDatabase(DATABASE, async (database) => {
      const transaction = database.transaction(
        'pending-file-changes',
        'readwrite',
      )
      const store = transaction.objectStore('pending-file-changes')
      const previous = await requestResult(store.get([vaultKey, path]))
      const next: PendingFileChange = {
        vaultKey,
        path,
        operation,
        localRevision: isPendingFileChange(previous)
          ? previous.localRevision + 1
          : 1,
        changedAt: Date.now(),
      }
      store.put(next)
      await transactionComplete(transaction)
      return next
    })
    memory.set(path, stored)
    return stored
  } catch {
    return fallback
  }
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
  }).catch(() => {})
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

function isPendingFileChange(value: unknown): value is PendingFileChange {
  return isRecord(value) &&
    typeof value.vaultKey === 'string' &&
    typeof value.path === 'string' &&
    (value.operation === 'set' || value.operation === 'remove') &&
    Number.isInteger(value.localRevision) &&
    (value.localRevision as number) > 0 &&
    typeof value.changedAt === 'number'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
