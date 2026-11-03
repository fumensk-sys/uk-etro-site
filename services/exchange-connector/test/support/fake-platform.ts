import { createHash } from "node:crypto"
import http from "node:http"
import type { AddressInfo } from "node:net"

// Фиктивная платформа по контракту API приёма v1 для тестов коннектора: дедупликация по источнику
// и элементу, ожидание содержимого по sha256, lookup, heartbeat и ошибки. Сбои задаются на следующий запрос.

export type PlatformFault = { path: RegExp; kind: "drop-after" | "drop-before" | "status"; status?: number; code?: string }

type Message = { id: string; source: string; item: string; attachments: Array<{ partKey: string; sha256: string; size: number; state: string; reason: string | null }> }

export async function startFakePlatform(token: string) {
  const messages: Message[] = []
  const blobs = new Map<string, Buffer>()
  const heartbeats: unknown[] = []
  const errors = new Map<string, Record<string, unknown>>()
  const faults: PlatformFault[] = []
  const log: Array<{ method: string; path: string; status: number }> = []
  let counter = 0

  const view = (message: Message) => {
    const uploads = new Map<string, number>()
    for (const a of message.attachments) if (a.state === "AWAITING_UPLOAD") uploads.set(a.sha256, a.size)
    return {
      id: message.id,
      state: message.attachments.some((a) => a.state === "AWAITING_UPLOAD") ? "RECEIVING" : "COMPLETE",
      uploads: [...uploads].map(([sha256, size]) => ({ sha256, size })),
      attachments: message.attachments.map(({ partKey, state, reason }) => ({ partKey, state, reason })),
    }
  }

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on("data", (chunk: Buffer) => chunks.push(chunk))
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://fake")
      const body = Buffer.concat(chunks)
      const reply = (status: number, json: unknown) => {
        log.push({ method: req.method ?? "", path: url.pathname, status })
        const faultIndex = faults.findIndex((fault) => fault.kind === "drop-after" && fault.path.test(url.pathname))
        if (faultIndex >= 0) {
          faults.splice(faultIndex, 1)
          req.socket.destroy()
          return
        }
        res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(json))
      }
      if (req.headers.authorization !== `Bearer ${token}`) return reply(401, { error: "Неверный токен коннектора.", code: "MACHINE_UNAUTHORIZED" })
      const before = faults.findIndex((fault) => fault.kind !== "drop-after" && fault.path.test(url.pathname))
      if (before >= 0) {
        const fault = faults.splice(before, 1)[0]!
        if (fault.kind === "drop-before") {
          req.socket.destroy()
          return
        }
        return reply(fault.status ?? 500, { error: "Сбой", code: fault.code ?? "INTERNAL" })
      }

      if (req.method === "POST" && url.pathname === "/api/ingest/v1/messages") {
        const input = JSON.parse(body.toString("utf8"))
        const known = messages.find((m) => m.source === input.source.key && m.item === input.item.key)
        if (known) return reply(200, { ...view(known), duplicate: true })
        counter += 1
        const message: Message = {
          id: `msg-${counter}`,
          source: input.source.key,
          item: input.item.key,
          attachments: input.message.attachments.map((a: { partKey: string; sha256: string; size: number; connectorState: string; connectorReason: string | null }) => ({
            partKey: a.partKey,
            sha256: a.sha256,
            size: a.size,
            state: a.connectorState === "SEND" ? (blobs.has(a.sha256) ? "STORED" : "AWAITING_UPLOAD") : a.connectorState,
            reason: a.connectorState === "SEND" ? null : a.connectorReason,
          })),
        }
        messages.push(message)
        return reply(201, { ...view(message), duplicate: false })
      }
      const blob = /^\/api\/ingest\/v1\/blobs\/([0-9a-f]{64})$/.exec(url.pathname)
      if (req.method === "PUT" && blob) {
        const sha = blob[1]!
        if (createHash("sha256").update(body).digest("hex") !== sha) return reply(400, { error: "Контрольная сумма не совпадает.", code: "SHA256_MISMATCH" })
        const waiting = messages.flatMap((m) => m.attachments).filter((a) => a.sha256 === sha && a.state === "AWAITING_UPLOAD")
        if (!blobs.has(sha) && waiting.length === 0) return reply(409, { error: "Не ждём.", code: "BLOB_NOT_EXPECTED" })
        blobs.set(sha, body)
        waiting.forEach((a) => { a.state = "STORED" })
        return reply(200, { sha256: sha, stored: true, accepted: waiting.length, rejected: 0 })
      }
      if (req.method === "GET" && url.pathname === "/api/ingest/v1/messages/lookup") {
        const found = messages.find((m) => m.source === url.searchParams.get("source") && m.item === url.searchParams.get("item"))
        return reply(200, found ? { found: true, ...view(found) } : { found: false })
      }
      if (req.method === "POST" && url.pathname === "/api/ingest/v1/heartbeat") {
        heartbeats.push(JSON.parse(body.toString("utf8")))
        return reply(200, { receivedAt: new Date().toISOString() })
      }
      if (req.method === "POST" && url.pathname === "/api/ingest/v1/errors") {
        const input = JSON.parse(body.toString("utf8"))
        for (const entry of input.errors) errors.set(entry.key, entry)
        return reply(200, { accepted: input.errors.length })
      }
      return reply(404, { error: "Нет такого маршрута.", code: "NOT_FOUND" })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    messages,
    blobs,
    heartbeats,
    errors,
    faults,
    log,
    close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()) }),
  }
}
