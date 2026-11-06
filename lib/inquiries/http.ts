import { NextResponse } from "next/server"
import { getCapability, type Capability } from "@/lib/capabilities"
import type { FieldIssue } from "./validation"

/**
 * Ответы API модуля в формате контракта платформы (раздел 3):
 * { error: "текст для человека", code: "MACHINE_CODE", details? }.
 * После PR «Права, журнал…» заменяется на ApiError и withAuth из lib/api/*.
 */

export const NO_STORE = { "Cache-Control": "no-store" } as const

export type Env = NodeJS.ProcessEnv | Record<string, string | undefined>

export function jsonOk(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE })
}

export function apiError(
  status: number,
  code: string,
  error: string,
  options: { details?: unknown; headers?: Record<string, string> } = {},
): NextResponse {
  const body: Record<string, unknown> = { error, code }
  if (options.details !== undefined) body.details = options.details
  return NextResponse.json(body, { status, headers: { ...NO_STORE, ...options.headers } })
}

export function validationError(issues: FieldIssue[]): NextResponse {
  return apiError(400, "VALIDATION_ERROR", issues[0]?.message ?? "Проверьте заполнение полей.", {
    details: issues,
  })
}

export function featureGate(capability: Capability, env?: Env): NextResponse | null {
  if (getCapability(capability, env).enabled) return null
  return apiError(404, "FEATURE_DISABLED", "Раздел недоступен.")
}

export const unauthorized = () => apiError(401, "UNAUTHORIZED", "Войдите в личный кабинет.")
export const forbidden = () => apiError(403, "FORBIDDEN", "Недостаточно прав для этого действия.")

export function tooManyRequests(retryAfterSeconds: number): NextResponse {
  return apiError(429, "RATE_LIMITED", "Слишком много обращений. Попробуйте позже или позвоните нам.", {
    headers: { "Retry-After": String(retryAfterSeconds) },
  })
}

/** Тело JSON-запроса; null, если это не объект JSON. */
export async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const value = (await request.json()) as unknown
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}
