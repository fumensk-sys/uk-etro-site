import { createHash, createHmac, randomBytes } from "node:crypto"
import type { ZodTypeAny, z } from "zod"
import { httpRequest, TransportError, type HttpResponse } from "../http.js"
import {
  blobResponseSchema,
  errorResponseSchema,
  errorsResponseSchema,
  heartbeatResponseSchema,
  lookupResponseSchema,
  messageResponseSchema,
  relayClaimResponseSchema,
  relayResultResponseSchema,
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

export type PlatformOptions = {
  baseUrl: string
  token: string
  timeoutMs: number
  caFile?: string
  tlsPinSha256?: string[]
  /** Подпись HMAC-SHA256 (lib/api/machine-auth.ts платформы). */
  hmac?: { keyId: string; secret: Buffer }
  now?: () => number
}

/** Секрет HMAC из файла: base64/base64url или hex, не короче 32 байт. */
export function parseHmacSecret(value: string): Buffer {
  const raw = value.trim()
  const secret = /^[0-9a-f]+$/i.test(raw) && raw.length % 2 === 0 ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64")
  if (secret.length < 32) throw new Error("HMAC-ключ платформы короче 32 байт")
  return secret
}

export function signHeaders(input: { method: string; pathWithQuery: string; body: Buffer | undefined; keyId: string; secret: Buffer; nowMs: number; nonce?: string }): Record<string, string> {
  const timestamp = String(Math.floor(input.nowMs / 1000))
  const nonce = input.nonce ?? randomBytes(18).toString("base64url")
  const bodyHash = createHash("sha256").update(input.body ?? Buffer.alloc(0)).digest("hex")
  const canonical = [input.method.toUpperCase(), input.pathWithQuery, timestamp, nonce, bodyHash].join("\n")
  return {
    "X-Connector-Id": input.keyId,
    "X-Timestamp": timestamp,
    "X-Nonce": nonce,
    "X-Signature": createHmac("sha256", input.secret).update(canonical, "utf8").digest("hex"),
  }
}

export function createPlatformClient(options: PlatformOptions) {
  const base = options.baseUrl.replace(/\/+$/, "")
  const basePath = new URL(base).pathname.replace(/\/+$/, "")

  async function send<S extends ZodTypeAny>(
    method: "GET" | "POST" | "PUT",
    path: string,
    schema: S,
    body?: { json?: unknown; bytes?: Buffer; maxResponseBytes?: number },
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
    if (options.hmac) {
      Object.assign(
        headers,
        signHeaders({ method, pathWithQuery: `${basePath}${path}`, body: payload, keyId: options.hmac.keyId, secret: options.hmac.secret, nowMs: (options.now ?? Date.now)() }),
      )
    }

    let response: HttpResponse
    try {
      response = await httpRequest({
        url: `${base}${path}`,
        method,
        headers,
        body: payload,
        timeoutMs: options.timeoutMs,
        tls: { caFile: options.caFile, pinSha256: options.tlsPinSha256 },
        maxResponseBytes: body?.maxResponseBytes,
      })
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
    claimEmails: (limit: number) =>
      send("POST", "/api/connector/v1/email-outbox/claim", relayClaimResponseSchema, {
        json: { schemaVersion: 1, limit },
        // Пакет писем с HTML может превышать 1 МБ (дефолт httpRequest); поднимаем до 16 МБ,
        // чтобы claim не падал с TransportError («Ответ сервера больше допустимого» → kind: "uncertain").
        maxResponseBytes: 16 * 1024 * 1024,
      }),
    reportEmails: (results: unknown[]) =>
      send("POST", "/api/connector/v1/email-outbox/result", relayResultResponseSchema, { json: { schemaVersion: 1, results } }),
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
