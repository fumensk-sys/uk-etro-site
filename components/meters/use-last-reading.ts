"use client"

import { useEffect, useState } from "react"
import type { ReadingDto } from "@/lib/billing/meters-dto"
import { requestJson } from "./http"

type State = { loading: boolean; failed: boolean; reading: ReadingDto | null }

const cache = new Map<string, ReadingDto | null>()
const MAX_PARALLEL = 4
let active = 0
const waiting: Array<() => void> = []

async function limited<T>(task: () => Promise<T>): Promise<T> {
  if (active >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve))
  active += 1
  try {
    return await task()
  } finally {
    active -= 1
    waiting.shift()?.()
  }
}

/** Самое позднее действующее показание прибора: реестр показывает его в строке. */
export function latestReading(items: ReadingDto[]): ReadingDto | null {
  return (
    [...items]
      .filter((item) => item.isCurrent)
      .sort((a, b) => (a.readAt === b.readAt ? b.version - a.version : a.readAt < b.readAt ? 1 : -1))[0] ?? null
  )
}

/**
 * Последнее показание прибора для строки реестра. Список приборов его не отдаёт, поэтому запрашивается по одному
 * (не более четырёх параллельно) и запоминается; `version` сбрасывает запомненное после изменений.
 */
export function useLastReading(meterId: string, version = 0): State {
  const key = `${meterId}:${version}`
  const [state, setState] = useState<State & { key: string }>(() => ({
    key,
    loading: !cache.has(key),
    failed: false,
    reading: cache.get(key) ?? null,
  }))

  useEffect(() => {
    if (cache.has(key)) return
    let cancelled = false
    void limited(() => requestJson<{ items: ReadingDto[] }>(`/api/meters/${encodeURIComponent(meterId)}/readings`)).then((result) => {
      if (cancelled) return
      if (!result.ok) {
        setState({ key, loading: false, failed: true, reading: null })
        return
      }
      const reading = latestReading(result.data.items)
      cache.set(key, reading)
      setState({ key, loading: false, failed: false, reading })
    })
    return () => {
      cancelled = true
    }
  }, [key, meterId])

  if (state.key !== key) return { loading: !cache.has(key), failed: false, reading: cache.get(key) ?? null }
  return state
}
