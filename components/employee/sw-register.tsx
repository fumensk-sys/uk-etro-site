"use client"

import { useEffect } from "react"

/** Регистрирует оболочку PWA (ТЗ 2.2). Офлайн-режима нет: sw.js не кэширует данные заданий. */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return
    navigator.serviceWorker.register("/sw.js", { scope: "/employee" }).catch(() => {
      // Без service worker кабинет работает как обычный сайт.
    })
  }, [])
  return null
}
