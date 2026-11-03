import type { ZodTypeAny, z } from "zod"
import { httpRequest, TransportError, type HttpResponse } from "../http.js"
import {
  blobResponseSchema,
  errorResponseSchema,
  errorsResponseSchema,
  heartbeatResponseSchema,
  lookupResponseSchema,
  messageResponseSchema,
  type MessagePayload,
} from "./schema.js"

// Клиент API приёма. Адреса строятся только из baseUrl конфигурации.
//
// Исход запроса:
//   ok         — ответ прошёл проверку схемы
//   uncertain  — обрыв, таймаут или ответ не по схеме: неизвестно, принят ли запрос
//   retry      — платформа временно недоступна (5xx, 404 FEATURE_DISABLED, 429)
//   rejected   — платформа отклонила запрос (400, 403, 409, 413): повтор не поможет
//   unauthorized — неверный токен (401): отправка останавливается целиком

export type PlatformResult<T> =
  | { kind: "ok"; value: T }
  | { kind: "uncertain"; reason: string }
  | { kind: "retry"; code: string; retryAfterMs: number | null }
  | { kind: "rejected"; status: number; code: string }
  | { kind: "unauthorized" }

export type PlatformOptions = { baseUrl: string; token: string; timeoutMs: number; caFile?: string }

export function createPlatformClient(options: PlatformOptions) {
  const base = options.baseUrl.replace(/\/+$/, "")

  async function send<S extends ZodTypeAny>(
    method: "GET" | "POST" | "PUT",
    path: string,
    schema: S,
    body?: { json?: unknown; bytes?: Buffer },
  ): Promise<PlatformResult<z.infer<S>>> {
    const headers: Record<string, string> = { Authorization: `Bearer ${options.token}`, Accept: "application/json" }
    let payload: Buffer | undefined
    if (body?.json !== undefined) {
      payload = Buffer.from(JSON.stringify(body.json), "utf8")
      headers["Content-Type"] = "application/json"
    } else if (body?.bytes) {
      payload = body.bytes
      headers["Content-Type"] = "application/octet-stream"
    }
    if (payload) headers["Content-Length"] = String(payload.length)

    let response: HttpResponse
    try {
      response = await httpRequest({ url: `${base}${path}`, method, headers, body: payload, timeoutMs: options.timeoutMs, caFile: options.caFile })
    } catch (error) {
      if (error instanceof TransportError) return { kind: "uncertain", reason: error.message }
      throw error
    }
    return classify(response, schema)
  }

  return {
    postMessage: (payload: MessagePayload) => send("POST", "/api/ingest/v1/messages", messageResponseSchema, { json: payload }),
    putBlob: (sha256: string, bytes: Buffer) => send("PUT", `/api/ingest/v1/blobs/${sha256}`, blobResponseSchema, { bytes }),
    lookup: (source: string, item: string) =>
      send("GET", `/api/ingest/v1/messages/lookup?${new URLSearchParams({ source, item })}`, lookupResponseSchema),
    heartbeat: (payload: unknown) => send("POST", "/api/ingest/v1/heartbeat", heartbeatResponseSchema, { json: payload }),
    reportErrors: (payload: unknown) => send("POST", "/api/ingest/v1/errors", errorsResponseSchema, { json: payload }),
  }
}

export type PlatformClient = ReturnType<typeof createPlatformClient>

function parseJson(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString("utf8"))
  } catch {
    return undefined
  }
}

function classify<S extends ZodTypeAny>(response: HttpResponse, schema: S): PlatformResult<z.infer<S>> {
  const json = parseJson(response.body)
  if (response.status >= 200 && response.status < 300) {
    const parsed = schema.safeParse(json)
    return parsed.success ? { kind: "ok", value: parsed.data } : { kind: "uncertain", reason: "Ответ платформы не соответствует схеме" }
  }
  const error = errorResponseSchema.safeParse(json)
  const code = error.success ? error.data.code : `HTTP_${response.status}`
  if (response.status === 401) return { kind: "unauthorized" }
  if (response.status === 429) {
    const seconds = Number(response.headers["retry-after"])
    return { kind: "retry", code, retryAfterMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null }
  }
  if (response.status === 404 || response.status >= 500) return { kind: "retry", code, retryAfterMs: null }
  if (response.status >= 300 && response.status < 400) return { kind: "rejected", status: response.status, code: "REDIRECT_NOT_FOLLOWED" }
  return { kind: "rejected", status: response.status, code }
}
