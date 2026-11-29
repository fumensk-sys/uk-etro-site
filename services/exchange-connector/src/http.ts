import http from "node:http"
import https from "node:https"
import type { TLSSocket } from "node:tls"
import { tlsOptions, type TlsPolicy } from "./tls.js"

// Исходящие запросы службы. Перенаправления не выполняются, ответ ограничен по размеру,
// сертификат сервера проверяется всегда (tls.ts: цепочка + имя + закрепление SHA-256).

export type HttpRequest = {
  url: string
  method: "GET" | "POST" | "PUT"
  headers?: Record<string, string>
  body?: Buffer | string
  timeoutMs: number
  /** Устаревшее: то же, что tls.caFile. */
  caFile?: string
  tls?: TlsPolicy
  /** keep-alive агент: NTLM аутентифицирует TCP-соединение, рукопожатие идёт по одному сокету. */
  agent?: http.Agent | https.Agent
  maxResponseBytes?: number
}

export type HttpResponse = {
  status: number
  headers: http.IncomingHttpHeaders
  body: Buffer
  /** DER сертификата сервера (для привязки канала NTLM/EPA). */
  peerCertificate: Buffer | null
}

// Сеть или таймаут: результат запроса неизвестен.
export class TransportError extends Error {
  constructor(message: string, override readonly cause?: unknown) {
    super(message)
  }
}

export function httpRequest(request: HttpRequest): Promise<HttpResponse> {
  const url = new URL(request.url)
  const secure = url.protocol === "https:"
  const transport = secure ? https : http
  const maxBytes = request.maxResponseBytes ?? 1024 * 1024
  const policy: TlsPolicy = { ...request.tls, caFile: request.tls?.caFile ?? request.caFile }
  return new Promise((resolve, reject) => {
    const req = transport.request(
      url,
      {
        method: request.method,
        headers: request.headers,
        timeout: request.timeoutMs,
        agent: request.agent,
        ...(secure ? tlsOptions(policy, url.hostname) : {}),
      },
      (res) => {
        const chunks: Buffer[] = []
        let size = 0
        const socket = res.socket as TLSSocket
        const peer = secure && typeof socket.getPeerCertificate === "function" ? socket.getPeerCertificate() : null
        const peerCertificate = peer && peer.raw ? Buffer.from(peer.raw) : null
        res.on("data", (chunk: Buffer) => {
          size += chunk.length
          if (size > maxBytes) {
            req.destroy(new TransportError("Ответ сервера больше допустимого"))
            return
          }
          chunks.push(chunk)
        })
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks), peerCertificate }))
        res.on("error", (error) => reject(new TransportError("Обрыв при чтении ответа", error)))
      },
    )
    req.on("timeout", () => req.destroy(new TransportError("Таймаут запроса")))
    req.on("error", (error) => reject(error instanceof TransportError ? error : new TransportError(error.message, error)))
    if (request.body !== undefined) req.end(request.body)
    else req.end()
  })
}
