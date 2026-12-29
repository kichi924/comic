import type { ComicResult } from './job-result'

const DB_NAME = 'shengman-local-drafts'
const STORE = 'drafts'

type LocalDraft = { id: string, updatedAt: number, result: ComicResult }

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('INDEXEDDB_UNAVAILABLE')); return }
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE, { keyPath: 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function withoutTransientMedia(result: ComicResult) {
  return {
    ...result,
    panels: (result.panels || []).map(panel => ({ ...panel, motionSrc: undefined, motionEnabled: panel.motionType === 'video' ? false : panel.motionEnabled })),
  }
}

export async function saveLocalDraft(id: string, result: ComicResult) {
  if (!id || typeof indexedDB === 'undefined') return false
  try {
    const database = await openDatabase()
    const draft: LocalDraft = { id, updatedAt: Date.now(), result: withoutTransientMedia(result) }
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE, 'readwrite')
      transaction.objectStore(STORE).put(draft)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
    database.close()
    return true
  } catch { return false }
}

export async function readLocalDraft(id: string): Promise<LocalDraft | null> {
  if (!id || typeof indexedDB === 'undefined') return null
  try {
    const database = await openDatabase()
    const draft = await new Promise<LocalDraft | null>((resolve, reject) => {
      const request = database.transaction(STORE, 'readonly').objectStore(STORE).get(id)
      request.onsuccess = () => resolve(request.result || null)
      request.onerror = () => reject(request.error)
    })
    database.close()
    return draft
  } catch { return null }
}

export async function latestLocalDraft(): Promise<LocalDraft | null> {
  if (typeof indexedDB === 'undefined') return null
  try {
    const database = await openDatabase()
    const drafts = await new Promise<LocalDraft[]>((resolve, reject) => {
      const request = database.transaction(STORE, 'readonly').objectStore(STORE).getAll()
      request.onsuccess = () => resolve(request.result || [])
      request.onerror = () => reject(request.error)
    })
    database.close()
    return drafts.sort((a, b) => b.updatedAt - a.updatedAt)[0] || null
  } catch { return null }
}
