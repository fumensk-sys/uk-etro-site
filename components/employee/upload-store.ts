"use client"

import { useSyncExternalStore } from "react"
import { MAX_QUEUED_PHOTOS_PER_TASK, planTaskQueueAdmission, retryDelayMs } from "@/lib/employee/pwa-guards"

export type QueuedUploadStage = "before" | "after"

export type QueuedPhotoRecord = {
  key: string
  taskId: string
  stage: QueuedUploadStage
  fileName: string
  mime: string
  blob: Blob
  createdAt: number
  attempts: number
  nextRetryAt: number
  error?: string
}

export type QueuePersistenceBackend = {
  getAll(): Promise<QueuedPhotoRecord[]>
  getByTask(taskId: string): Promise<QueuedPhotoRecord[]>
  put(record: QueuedPhotoRecord): Promise<void>
  delete(key: string): Promise<void>
}

const DB_NAME = "uketro-employee-uploads"
const DB_VERSION = 1
const STORE_NAME = "photos"

/** Fallback-хранилище в памяти (SSR, приватный режим Safari, unit-тесты). */
export function createMemoryQueueBackend(): QueuePersistenceBackend {
  const rows = new Map<string, QueuedPhotoRecord>()
  return {
    async getAll() {
      return [...rows.values()].sort((a, b) => a.createdAt - b.createdAt)
    },
    async getByTask(taskId: string) {
      return [...rows.values()].filter((row) => row.taskId === taskId).sort((a, b) => a.createdAt - b.createdAt)
    },
    async put(record: QueuedPhotoRecord) {
      rows.set(record.key, record)
    },
    async delete(key: string) {
      rows.delete(key)
    },
  }
}

function openIndexedDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: "key" })
          store.createIndex("by_task", "taskId", { unique: false })
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
      request.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

function createIndexedDbBackend(): QueuePersistenceBackend {
  const memoryFallback = createMemoryQueueBackend()
  let dbPromise: Promise<IDBDatabase | null> | null = null

  const getDb = () => {
    if (!dbPromise) dbPromise = openIndexedDb()
    return dbPromise
  }

  return {
    async getAll() {
      const db = await getDb()
      if (!db) return memoryFallback.getAll()
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readonly")
          const req = tx.objectStore(STORE_NAME).getAll()
          req.onsuccess = () => {
            const list = Array.isArray(req.result) ? (req.result as QueuedPhotoRecord[]) : []
            resolve(list.sort((a, b) => a.createdAt - b.createdAt))
          }
          req.onerror = () => resolve(memoryFallback.getAll())
        } catch {
          resolve(memoryFallback.getAll())
        }
      })
    },
    async getByTask(taskId: string) {
      const db = await getDb()
      if (!db) return memoryFallback.getByTask(taskId)
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readonly")
          const index = tx.objectStore(STORE_NAME).index("by_task")
          const req = index.getAll(IDBKeyRange.only(taskId))
          req.onsuccess = () => {
            const list = Array.isArray(req.result) ? (req.result as QueuedPhotoRecord[]) : []
            resolve(list.sort((a, b) => a.createdAt - b.createdAt))
          }
          req.onerror = () => resolve(memoryFallback.getByTask(taskId))
        } catch {
          resolve(memoryFallback.getByTask(taskId))
        }
      })
    },
    async put(record: QueuedPhotoRecord) {
      await memoryFallback.put(record)
      const db = await getDb()
      if (!db) return
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readwrite")
          tx.objectStore(STORE_NAME).put(record)
          tx.oncomplete = () => resolve()
          tx.onerror = () => resolve()
          tx.onabort = () => resolve()
        } catch {
          resolve()
        }
      })
    },
    async delete(key: string) {
      await memoryFallback.delete(key)
      const db = await getDb()
      if (!db) return
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readwrite")
          tx.objectStore(STORE_NAME).delete(key)
          tx.oncomplete = () => resolve()
          tx.onerror = () => resolve()
          tx.onabort = () => resolve()
        } catch {
          resolve()
        }
      })
    },
  }
}

export function createUploadQueueStore(backend: QueuePersistenceBackend = createIndexedDbBackend()) {
  const pendingByTask = new Map<string, number>()
  const listeners = new Set<() => void>()
  let hydrated = false

  function emit() {
    for (const listener of listeners) listener()
  }

  function setTaskCount(taskId: string, count: number) {
    const normalized = Math.max(0, count)
    if ((pendingByTask.get(taskId) ?? 0) === normalized) return
    if (normalized > 0) pendingByTask.set(taskId, normalized)
    else pendingByTask.delete(taskId)
    emit()
  }

  async function refreshCounts() {
    const all = await backend.getAll()
    const counts = new Map<string, number>()
    for (const item of all) {
      counts.set(item.taskId, (counts.get(item.taskId) ?? 0) + 1)
    }
    let changed = pendingByTask.size !== counts.size
    if (!changed) {
      for (const [taskId, count] of counts) {
        if (pendingByTask.get(taskId) !== count) {
          changed = true
          break
        }
      }
    }
    if (changed) {
      pendingByTask.clear()
      for (const [taskId, count] of counts) pendingByTask.set(taskId, count)
      emit()
    }
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getTaskPendingCount(taskId: string): number {
      return pendingByTask.get(taskId) ?? 0
    },
    getTotalPendingCount(): number {
      let total = 0
      for (const value of pendingByTask.values()) total += value
      return total
    },
    setTaskCount,
    async hydrate() {
      if (hydrated) return
      hydrated = true
      await refreshCounts()
    },
    async listTaskRecords(taskId: string): Promise<QueuedPhotoRecord[]> {
      const records = await backend.getByTask(taskId)
      setTaskCount(taskId, records.length)
      return records
    },
    async enqueue(record: Omit<QueuedPhotoRecord, "attempts" | "nextRetryAt">): Promise<{ ok: true; record: QueuedPhotoRecord } | { ok: false; error: string }> {
      const existing = await backend.getByTask(record.taskId)
      const admission = planTaskQueueAdmission(existing.length, 1, MAX_QUEUED_PHOTOS_PER_TASK)
      if (admission.allowedCount === 0) {
        return {
          ok: false,
          error: `В очереди уже ${MAX_QUEUED_PHOTOS_PER_TASK} фото по этому заданию. Дождитесь отправки или уберите лишние.`,
        }
      }
      const full: QueuedPhotoRecord = { ...record, attempts: 0, nextRetryAt: 0 }
      await backend.put(full)
      setTaskCount(record.taskId, existing.length + 1)
      return { ok: true, record: full }
    },
    async markFailed(key: string, taskId: string, error: string, now = Date.now()): Promise<QueuedPhotoRecord | null> {
      const existing = await backend.getByTask(taskId)
      const found = existing.find((item) => item.key === key)
      if (!found) return null
      const attempts = found.attempts + 1
      const updated: QueuedPhotoRecord = {
        ...found,
        attempts,
        nextRetryAt: now + retryDelayMs(attempts),
        error,
      }
      await backend.put(updated)
      setTaskCount(taskId, existing.length)
      return updated
    },
    async remove(key: string, taskId: string): Promise<void> {
      await backend.delete(key)
      const remaining = await backend.getByTask(taskId)
      setTaskCount(taskId, remaining.length)
    },
  }
}

const defaultStore = createUploadQueueStore()

export function setPendingUploads(taskId: string, count: number): void {
  defaultStore.setTaskCount(taskId, count)
}

export function hydratePendingUploads(): Promise<void> {
  return defaultStore.hydrate()
}

export function listQueuedTaskPhotos(taskId: string): Promise<QueuedPhotoRecord[]> {
  return defaultStore.listTaskRecords(taskId)
}

export function enqueueQueuedTaskPhoto(record: Omit<QueuedPhotoRecord, "attempts" | "nextRetryAt">) {
  return defaultStore.enqueue(record)
}

export function markQueuedTaskPhotoFailed(key: string, taskId: string, error: string) {
  return defaultStore.markFailed(key, taskId, error)
}

export function removeQueuedTaskPhoto(key: string, taskId: string): Promise<void> {
  return defaultStore.remove(key, taskId)
}

export function usePendingUploads(taskId: string): number {
  return useSyncExternalStore(
    defaultStore.subscribe,
    () => defaultStore.getTaskPendingCount(taskId),
    () => 0,
  )
}

export function useTotalPendingUploads(): number {
  return useSyncExternalStore(
    defaultStore.subscribe,
    () => defaultStore.getTotalPendingCount(),
    () => 0,
  )
}
