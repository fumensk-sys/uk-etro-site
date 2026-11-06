"use client"

import { useSyncExternalStore } from "react"

// Состояние сети браузера. Кабинет без связи не работает (ТЗ 2.2: без офлайн-режима):
// показываем предупреждение и не даём отправлять действия.
function subscribe(callback: () => void) {
  window.addEventListener("online", callback)
  window.addEventListener("offline", callback)
  return () => {
    window.removeEventListener("online", callback)
    window.removeEventListener("offline", callback)
  }
}

export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  )
}
