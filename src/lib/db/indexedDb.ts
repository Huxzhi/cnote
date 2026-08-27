export interface IndexedDatabaseDefinition {
  name: string
  version: number
  upgrade(database: IDBDatabase, transaction: IDBTransaction): void
}

export function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined'
}

/** Opens one short-lived connection and closes it after the callback settles. */
export async function usingIndexedDatabase<T>(
  definition: IndexedDatabaseDefinition,
  run: (database: IDBDatabase) => T | Promise<T>,
): Promise<T> {
  const database = await openIndexedDatabase(definition)
  try {
    return await run(database)
  } finally {
    database.close()
  }
}

export function openIndexedDatabase(
  definition: IndexedDatabaseDefinition,
): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let rejected = false
    const request = indexedDB.open(definition.name, definition.version)
    request.onupgradeneeded = () => {
      try {
        definition.upgrade(request.result, request.transaction!)
      } catch (error) {
        rejected = true
        request.transaction?.abort()
        reject(error)
      }
    }
    request.onsuccess = () => {
      const database = request.result
      if (rejected) {
        database.close()
        return
      }
      database.onversionchange = () => database.close()
      resolve(database)
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => {
      rejected = true
      reject(new Error(`IndexedDB database is blocked: ${definition.name}`))
    }
  })
}

export function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export function transactionComplete(
  transaction: IDBTransaction,
): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(
      transaction.error ?? new Error('IndexedDB transaction was aborted'),
    )
  })
}
