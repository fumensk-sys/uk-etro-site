"use client"

import { useEffect } from "react"
import { apiErrorText } from "@/lib/api-error-text"

// Ответы /api с служебным кодом вместо текста («FEATURE_DISABLED», «INVALID_EMAIL») показываются на
// экране по-русски: код остаётся в поле code, в поле error — русский текст.
const MARK = "__ruApiErrors"

export function RussianApiErrors() {
  useEffect(() => {
    const target = window as unknown as Record<string, unknown>
    if (target[MARK]) return
    target[MARK] = true
    const original = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const response = await original(input, init)
      if (response.ok) return response
      if (!(response.headers.get("content-type") ?? "").includes("application/json")) return response
      try {
        const data = (await response.clone().json()) as Record<string, unknown> | null
        if (data && typeof data.error === "string" && !/[\u0400-\u04FF]/.test(data.error)) {
          const headers = new Headers(response.headers)
          headers.delete("content-length")
          headers.delete("content-encoding")
          return new Response(JSON.stringify({ ...data, code: data.code ?? data.error, error: apiErrorText(data.error) }), {
            status: response.status,
            statusText: response.statusText,
            headers,
          })
        }
      } catch {
        // не JSON: ответ остаётся как есть
      }
      return response
    }
  }, [])
  return null
}
