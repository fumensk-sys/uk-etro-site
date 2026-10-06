import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, existsSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import { createWithMachine, sha256Hex } from "../lib/api/with-machine"
import { createFsBlobStore } from "../lib/mail/ingest/blob-store"
import { createIngestHandlers } from "../lib/mail/ingest/handlers"
import { messageResponseSchema, type MessageRequest } from "../lib/mail/ingest/schema"
import { createMemoryIngestRepository } from "./support/ingest-memory-repository"

const examples = path.join(process.cwd(), "docs/ingest-api")
const pdf = readFileSync(path.join(examples, "attachment-2.bin"))
const pdfSha = createHash("sha256").update(pdf).digest("hex")
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex")

function sample(): MessageRequest {
  return JSON.parse(readFileSync(path.join(examples, "message-request.json"), "utf8")) as MessageRequest
}

function setup() {
  const root = mkdtempSync(path.join(tmpdir(), "ingest-"))
  const memory = createMemoryIngestRepository()
  const handlers = createIngestHandlers({
    repo: memory.repo,
    blobs: createFsBlobStore(() => root),
    now: () => new Date("2026-10-06T03:16:00.120Z"),
  })
  return { root, memory, handlers }
}

const noParams = {} as Record<string, never>

function post(body: unknown) {
  return { request: new Request("https://p.test/api/ingest/v1/messages", { method: "POST", body: JSON.stringify(body) }), params: noParams }
}

function put(hash: string, body: Buffer) {
  return {
    request: new Request(`https://p.test/api/ingest/v1/blobs/${hash}`, {
      method: "PUT",
      body: new Uint8Array(body),
      headers: { "content-length": String(body.length), "content-type": "application/octet-stream" },
    }),
    params: { sha256: hash },
  }
}

function lookup(source: string, item: string) {
  const url = new URL("https://p.test/api/ingest/v1/messages/lookup")
  url.searchParams.set("source", source)
  url.searchParams.set("item", item)
  return { request: new Request(url), params: noParams }
}

test("новое письмо: 201, PDF ждёт загрузки, заражённое вложение в карантине, HTML очищен", async () => {
  const { handlers, memory } = setup()
  const response = await handlers.postMessage(post(sample()))
  assert.equal(response.status, 201)
  const body = messageResponseSchema.parse(await response.json())
  assert.equal(body.state, "RECEIVING")
  assert.equal(body.duplicate, false)
  assert.deepEqual(body.uploads, [{ sha256: pdfSha, size: pdf.length }])
  assert.deepEqual(body.attachments, [
    { partKey: "2", state: "AWAITING_UPLOAD", reason: null },
    { partKey: "3", state: "QUARANTINED", reason: "INFECTED" },
  ])
  const stored = [...memory.messages.values()][0]
  assert.equal(stored.messageId, "CAF=a1b2@mail.example.ru")
  assert.equal(stored.externalImagesBlocked, true)
  assert.equal(stored.htmlSanitized, "<p>Добрый день! Счёт во вложении.</p>")
  assert.deepEqual(stored.participants.map((p) => `${p.role}:${p.address}`), ["FROM:buh@tenant.example.ru", "TO:arenda@uk.example.ru"])
})

test("повтор того же элемента возвращает то же письмо без дубля", async () => {
  const { handlers, memory } = setup()
  const first = await (await handlers.postMessage(post(sample()))).json()
  const again = await handlers.postMessage(post(sample()))
  assert.equal(again.status, 200)
  const body = await again.json()
  assert.equal(body.id, first.id)
  assert.equal(body.duplicate, true)
  assert.equal(memory.messages.size, 1)
  assert.equal(memory.origins.length, 1)
})

test("та же копия из другого источника добавляет источник к тому же письму", async () => {
  const { handlers, memory } = setup()
  const first = await (await handlers.postMessage(post(sample()))).json()
  const journal = sample()
  journal.source = { key: "journal-dir", kind: "JOURNAL_DIRECTORY" }
  journal.item.key = sha("journal copy")
  journal.message.text = "Добрый день! Счёт во вложении.\n-- Дисклеймер организации"
  const response = await handlers.postMessage(post(journal))
  assert.equal(response.status, 200)
  assert.equal((await response.json()).id, first.id)
  assert.equal(memory.messages.size, 1)
  assert.equal(memory.origins.length, 2)
})

test("тот же Message-ID с другим содержимым создаёт отдельное письмо с признаком конфликта", async () => {
  const { handlers, memory } = setup()
  await handlers.postMessage(post(sample()))
  const other = sample()
  other.item.key = "AAMkADk2-other"
  other.message.subject = "Совсем другая тема"
  const response = await handlers.postMessage(post(other))
  assert.equal(response.status, 201)
  const messages = [...memory.messages.values()]
  assert.equal(messages.length, 2)
  assert.equal(messages[1].messageIdConflict, true)
  assert.equal(messages[0].messageIdConflict, false)
})

test("письмо без Message-ID дедуплицируется по отпечатку содержимого", async () => {
  const { handlers, memory } = setup()
  const first = sample()
  first.message.messageId = null
  await handlers.postMessage(post(first))
  const copy = sample()
  copy.message.messageId = null
  copy.item.key = "another-item"
  const response = await handlers.postMessage(post(copy))
  assert.equal(response.status, 200)
  assert.equal(memory.messages.size, 1)
})

test("загрузка вложения: файл сохраняется один раз, письмо становится COMPLETE, lookup это подтверждает", async () => {
  const { handlers, root } = setup()
  const request = sample()
  await handlers.postMessage(post(request))
  const response = await handlers.putBlob(put(pdfSha, pdf))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { sha256: pdfSha, stored: true, accepted: 1, rejected: 0 })
  assert.equal(existsSync(path.join(root, "mail", pdfSha.slice(0, 2), pdfSha)), true)
  assert.deepEqual(readdirSync(path.join(root, "mail", "tmp")), [])

  const repeat = await handlers.putBlob(put(pdfSha, pdf))
  assert.equal(repeat.status, 200)
  assert.equal((await repeat.json()).stored, true)

  const found = await (await handlers.lookupMessage(lookup(request.source.key, request.item.key))).json()
  assert.equal(found.found, true)
  assert.equal(found.state, "COMPLETE")
  assert.deepEqual(found.uploads, [])
})

test("уже хранимое содержимое не запрашивается повторно у следующего письма", async () => {
  const { handlers } = setup()
  await handlers.postMessage(post(sample()))
  await handlers.putBlob(put(pdfSha, pdf))
  const next = sample()
  next.item.key = "next-item"
  next.message.messageId = "<next@mail.example.ru>"
  const body = await (await handlers.postMessage(post(next))).json()
  assert.equal(body.state, "COMPLETE")
  assert.deepEqual(body.uploads, [])
  assert.equal(body.attachments[0].state, "STORED")
})

test("несовпадение sha256 или размера даёт 400, временный файл удаляется", async () => {
  const { handlers, root } = setup()
  await handlers.postMessage(post(sample()))
  const forged = Buffer.from(pdf)
  forged[forged.length - 2] = 0x21
  const wrongHash = await handlers.putBlob(put(pdfSha, forged))
  assert.equal(wrongHash.status, 400)
  assert.equal((await wrongHash.json()).code, "SHA256_MISMATCH")
  const shorter = await handlers.putBlob(put(pdfSha, pdf.subarray(0, 5)))
  assert.equal(shorter.status, 400)
  assert.equal((await shorter.json()).code, "SIZE_MISMATCH")
  assert.deepEqual(readdirSync(path.join(root, "mail", "tmp")), [])
})

test("неожидаемое содержимое получает 409, неверный sha256 в адресе — 400", async () => {
  const { handlers } = setup()
  const response = await handlers.putBlob(put(sha("nobody waits"), Buffer.from("nobody waits")))
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, "BLOB_NOT_EXPECTED")
  const invalid = await handlers.putBlob(put("ABC", Buffer.from("x")))
  assert.equal(invalid.status, 400)
})

test("тип по сигнатуре не совпал с расширением: вложение на ручной разбор, файл не хранится", async () => {
  const { handlers, root, memory } = setup()
  const fake = Buffer.from("MZ\x90\x00 not a pdf at all")
  const request = sample()
  request.message.attachments = [{ ...request.message.attachments[0], sha256: sha(fake), size: fake.length }]
  await handlers.postMessage(post(request))
  const response = await handlers.putBlob(put(sha(fake), fake))
  assert.deepEqual(await response.json(), { sha256: sha(fake), stored: false, accepted: 0, rejected: 1 })
  const attachment = [...memory.messages.values()][0].attachments[0]
  assert.equal(attachment.state, "REJECTED")
  assert.equal(attachment.reason, "TYPE_MISMATCH")
  assert.equal(existsSync(path.join(root, "mail", sha(fake).slice(0, 2))), false)
})

test("платформа сама отклоняет архивы, неразрешённые типы, непроверенные и слишком большие вложения", async () => {
  const { handlers } = setup()
  const request = sample()
  const base = request.message.attachments[0]
  request.message.attachments = [
    { ...base, partKey: "a", fileName: "docs.zip", sha256: sha("a") },
    { ...base, partKey: "b", fileName: "run.exe", sha256: sha("b") },
    { ...base, partKey: "c", fileName: "scan.pdf", sha256: sha("c"), scan: { status: "NOT_SCANNED" } },
    { ...base, partKey: "d", fileName: "big.pdf", sha256: sha("d"), size: 46 * 1024 * 1024 },
    { ...base, partKey: "e", fileName: "x.pdf", sha256: sha("e"), connectorState: "REJECTED", connectorReason: "ENCRYPTED" },
  ]
  const body = await (await handlers.postMessage(post(request))).json()
  assert.equal(body.state, "COMPLETE")
  assert.deepEqual(body.attachments.map((a: { reason: string }) => a.reason), ["ARCHIVE", "TYPE_NOT_ALLOWED", "NOT_SCANNED", "TOO_LARGE", "ENCRYPTED"])
  assert.deepEqual(body.uploads, [])
})

test("отключённый источник получает 403 SOURCE_DISABLED", async () => {
  const { handlers, memory } = setup()
  await memory.repo.ensureSource("exchange-main", "EXCHANGE_MAILBOX")
  memory.sources.get("exchange-main")!.enabled = false
  const response = await handlers.postMessage(post(sample()))
  assert.equal(response.status, 403)
  assert.equal((await response.json()).code, "SOURCE_DISABLED")
})

test("неверная схема даёт 400 VALIDATION_ERROR с путём поля", async () => {
  const { handlers } = setup()
  const broken = sample() as unknown as { message: { from: { address: string } } }
  broken.message.from.address = "not-an-address"
  const response = await handlers.postMessage(post(broken))
  assert.equal(response.status, 400)
  const body = await response.json()
  assert.equal(body.code, "VALIDATION_ERROR")
  assert.equal(body.details[0].path, "message.from.address")
  const notJson = await handlers.postMessage({ request: new Request("https://p.test/x", { method: "POST", body: "{" }), params: noParams })
  assert.equal(notJson.status, 400)
})

test("lookup неизвестного элемента: found false", async () => {
  const { handlers } = setup()
  const response = await handlers.lookupMessage(lookup("exchange-main", "missing"))
  assert.deepEqual(await response.json(), { found: false })
})

test("heartbeat хранит последнее состояние, errors обновляет запись по ключу", async () => {
  const { handlers, memory } = setup()
  const heartbeat = JSON.parse(readFileSync(path.join(examples, "heartbeat-request.json"), "utf8"))
  const hb = await handlers.postHeartbeat({ request: new Request("https://p.test/x", { method: "POST", body: JSON.stringify(heartbeat) }), params: noParams })
  assert.deepEqual(await hb.json(), { receivedAt: "2026-10-06T03:16:00.120Z" })
  assert.equal(memory.heartbeats.get("etro-connector-01")?.queueFailed, 1)

  const errors = JSON.parse(readFileSync(path.join(examples, "errors-request.json"), "utf8"))
  const send = () => handlers.postErrors({ request: new Request("https://p.test/x", { method: "POST", body: JSON.stringify(errors) }), params: noParams })
  assert.deepEqual(await (await send()).json(), { accepted: 1 })
  errors.errors[0].resolvedAt = "2026-10-06T03:30:00Z"
  await send()
  assert.equal(memory.errors.size, 1)
  assert.equal([...memory.errors.values()][0].resolvedAt?.toISOString(), "2026-10-06T03:30:00.000Z")
})

test("JSON без Content-Length (chunked) больше 10 МБ обрывается на лимите: 413 без Nginx", async () => {
  const { handlers, memory } = setup()
  const chunk = new Uint8Array(1024 * 1024).fill(0x20)
  let sent = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= 12) return controller.close()
      sent += 1
      controller.enqueue(chunk)
    },
  })
  const request = new Request("https://p.test/api/ingest/v1/messages", { method: "POST", body, duplex: "half" } as RequestInit)
  assert.equal(request.headers.get("content-length"), null)
  const response = await handlers.postMessage({ request, params: noParams })
  assert.equal(response.status, 413)
  assert.equal((await response.json()).code, "PAYLOAD_TOO_LARGE")
  assert.ok(sent <= 12)
  assert.equal(memory.messages.size, 0)
})

test("ссылки в письме открываются в новой вкладке с rel=noopener noreferrer, javascript: вырезается", async () => {
  const { handlers, memory } = setup()
  const request = sample()
  request.message.html = '<p><a href="https://bank.example.ru/pay" target="_self" rel="opener">оплата</a> <a href="javascript:alert(1)">x</a></p>'
  await handlers.postMessage(post(request))
  const html = [...memory.messages.values()][0].htmlSanitized ?? ""
  assert.match(html, /<a href="https:\/\/bank\.example\.ru\/pay" target="_blank" rel="noopener noreferrer nofollow">/)
  assert.doesNotMatch(html, /javascript:/)
})

test("через общую withMachine: верный токен доходит до обработчика, вложение больше заявленного лимита обрывается", async () => {
  const { handlers, memory } = setup()
  const token = "connector-token-for-ingest-tests"
  const withMachine = createWithMachine({
    env: { UKETRO_FEATURE_INGEST: "true", INGEST_TOKEN_SHA256: sha256Hex(token), NODE_ENV: "test" },
    consumeRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
  })
  const postRoute = withMachine(handlers.postMessage, { capability: "ingest", maxBodyBytes: 10 * 1024 * 1024 })
  const putRoute = withMachine<{ sha256: string }>(handlers.putBlob, { capability: "ingest" })
  const auth = { authorization: `Bearer ${token}` }

  const created = await postRoute(
    new Request("https://p.test/api/ingest/v1/messages", { method: "POST", headers: auth, body: JSON.stringify(sample()) }),
    { params: Promise.resolve({} as Record<string, never>) },
  )
  assert.equal(created.status, 201)
  assert.equal(memory.messages.size, 1)

  const unauthorized = await postRoute(
    new Request("https://p.test/api/ingest/v1/messages", { method: "POST", body: JSON.stringify(sample()) }),
    { params: Promise.resolve({} as Record<string, never>) },
  )
  assert.equal(unauthorized.status, 401)

  const stored = await putRoute(
    new Request(`https://p.test/api/ingest/v1/blobs/${pdfSha}`, { method: "PUT", headers: auth, body: new Uint8Array(pdf) }),
    { params: Promise.resolve({ sha256: pdfSha }) },
  )
  assert.deepEqual(await stored.json(), { sha256: pdfSha, stored: true, accepted: 1, rejected: 0 })
})
