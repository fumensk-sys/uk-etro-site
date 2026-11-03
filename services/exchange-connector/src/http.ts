import { readFileSync } from "node:fs"
import http from "node:http"
import https from "node:https"

// Исходящие запросы службы. Перенаправления не выполняются, ответ ограничен по размеру,
// сертификат сервера проверяется (системные корни или указанный файл цепочки).

export type HttpRequest = {
  url: string
  method: "GET" | "POST" | "PUT"
  headers?: Record<string, string>
  body?: Buffer | string
  timeoutMs: number
  caFile?: string
  maxResponseBytes?: number
}

export type HttpResponse = { status: number; headers: http.IncomingHttpHeaders; body: Buffer }

// Сеть или таймаут: результат запроса неизвестен.
export class TransportError extends Error {
  constructor(message: string, override readonly cause?: unknown) {
    super(message)
  }
}

const caCache = new Map<string, Buffer>()

export function httpRequest(request: HttpRequest): Promise<HttpResponse> {
  const url = new URL(request.url)
  const transport = url.protocol === "https:" ? https : http
  const maxBytes = request.maxResponseBytes ?? 1024 * 1024
  let ca: Buffer | undefined
  if (request.caFile) {
    ca = caCache.get(request.caFile) ?? readFileSync(request.caFile)
    caCache.set(request.caFile, ca)
  }
  return new Promise((resolve, reject) => {
    const req = transport.request(
      url,
      {
        method: request.method,
        headers: request.headers,
        timeout: request.timeoutMs,
        ...(url.protocol === "https:" ? { ca, rejectUnauthorized: true, minVersion: "TLSv1.2" as const } : {}),
      },
      (res) => {
        const chunks: Buffer[] = []
        let size = 0
        res.on("data", (chunk: Buffer) => {
          size += chunk.length
          if (size > maxBytes) {
            req.destroy(new TransportError("Ответ сервера больше допустимого"))
            return
          }
          chunks.push(chunk)
        })
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }))
        res.on("error", (error) => reject(new TransportError("Обрыв при чтении ответа", error)))
      },
    )
    req.on("timeout", () => req.destroy(new TransportError("Таймаут запроса")))
    req.on("error", (error) => reject(error instanceof TransportError ? error : new TransportError(error.message, error)))
    if (request.body !== undefined) req.end(request.body)
    else req.end()
  })
}
