"use client"

import { useSyncExternalStore } from "react"

// Сколько фото задания ещё не сохранено на сервере (загружается или не загрузилось). Фотоотчёт
// пишет сюда, кнопка «Завершить» читает: незавершённая загрузка видна и не считается (ТЗ 3.2.4).
const pending = new Map<string, number>()
const listeners = new Set<() => void>()

export function setPendingUploads(taskId: string, count: number): void {
  if ((pending.get(taskId) ?? 0) === count) return
  if (count > 0) pending.set(taskId, count)
  else pending.delete(taskId)
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function usePendingUploads(taskId: string): number {
  return useSyncExternalStore(
    subscribe,
    () => pending.get(taskId) ?? 0,
    () => 0,
  )
}
