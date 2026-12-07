/**
 * Local autosave in IndexedDB: one JSON session record plus the original song files (kept as uploaded, so
 * nothing is re-encoded and a reload decodes them exactly as the first time). Nothing ever leaves the machine.
 */
const DB = 'aetherstage'
const SESSION = 'session'
const FILES = 'files'

let opening: Promise<IDBDatabase> | undefined

function open() {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(SESSION)
      request.result.createObjectStore(FILES)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => { opening = undefined; reject(request.error) }
  })
  return opening
}

function done(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = transaction.onabort = () => reject(transaction.error)
  })
}

function get<T>(store: string, key: IDBValidKey) {
  return open().then(db => new Promise<T | undefined>((resolve, reject) => {
    const request = db.transaction(store).objectStore(store).get(key)
    request.onsuccess = () => resolve(request.result as T | undefined)
    request.onerror = () => reject(request.error)
  }))
}

export const loadSessionJson = () => get<string>(SESSION, 'current')

export const loadFile = (id: string) => get<Blob>(FILES, id)

export async function storeFile(id: string, file: Blob) {
  const transaction = (await open()).transaction(FILES, 'readwrite')
  transaction.objectStore(FILES).put(file, id)
  await done(transaction)
}

export async function saveSession(json: string) {
  const transaction = (await open()).transaction(SESSION, 'readwrite')
  transaction.objectStore(SESSION).put(json, 'current')
  await done(transaction)
}

/**
 * Songs are deleted only when the user removes them (or presses NEW), never by pruning against the current save,
 * so a restore hiccup can never destroy the original file; an unreferenced file just waits for NEW.
 */
export async function deleteFile(id: string) {
  const transaction = (await open()).transaction(FILES, 'readwrite')
  transaction.objectStore(FILES).delete(id)
  await done(transaction)
}

export async function clearSession() {
  const transaction = (await open()).transaction([SESSION, FILES], 'readwrite')
  transaction.objectStore(SESSION).clear()
  transaction.objectStore(FILES).clear()
  await done(transaction)
}
