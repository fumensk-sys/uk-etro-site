"use client"

import { useEffect, useState } from "react"

/** Рабочее место разбора сообщает меню, что очередь изменилась (связали, отклонили, вернули). */
export const MAIL_QUEUE_EVENT = "uketro:mail-queue-changed"

export function notifyMailQueueChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(MAIL_QUEUE_EVENT))
}

/** Размер очереди ручного разбора для значка в меню: начальное значение даёт layout, дальше обновляет событие. */
export function useMailQueueCount(initial: number, enabled: boolean) {
  const [count, setCount] = useState(initial)

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    async function reload() {
      try {
        const response = await fetch("/api/mail/messages?triage=queue&pageSize=1", { credentials: "include", cache: "no-store" })
        if (!response.ok) return
        const data = (await response.json()) as { total?: number }
        if (!cancelled && typeof data.total === "number") setCount(data.total)
      } catch {
        // Значок необязателен: при сбое остаётся прежнее число.
      }
    }
    window.addEventListener(MAIL_QUEUE_EVENT, reload)
    return () => {
      cancelled = true
      window.removeEventListener(MAIL_QUEUE_EVENT, reload)
    }
  }, [enabled])

  return count
}
