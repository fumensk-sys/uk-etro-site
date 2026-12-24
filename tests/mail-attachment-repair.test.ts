import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import type { PrismaClient } from "@prisma/client"
import { createFsBlobStore } from "../lib/mail/ingest/blob-store"
import { createIngestHandlers, matchAttachmentsForRepair } from "../lib/mail/ingest/handlers"
import { createPrismaIngestRepository } from "../lib/mail/ingest/prisma-repository"
import { lookupResponseSchema, messageResponseSchema, type AttachmentInput, type MessageRequest } from "../lib/mail/ingest/schema"
import type { MessageAttachmentView } from "../lib/mail/ingest/repository"
import { createMemoryIngestRepository } from "./support/ingest-memory-repository"

const PDF_BYTES = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n")
const PDF_SHA = createHash("sha256").update(PDF_BYTES).digest("hex")

const PDF2_BYTES = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Title (Act 2) >>\nendobj\n%%EOF\n")
const PDF2_SHA = createHash("sha256").update(PDF2_BYTES).digest("hex")

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52])
const PNG_SHA = createHash("sha256").update(PNG_BYTES).digest("hex")

const EXE_BYTES = Buffer.from("MZ\x90\x00not-allowed-executable")
const EXE_SHA = createHash("sha256").update(EXE_BYTES).digest("hex")

const EICAR_BYTES = Buffer.from("X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*")
const EICAR_SHA = createHash("sha256").update(EICAR_BYTES).digest("hex")

const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex")
const noParams = {} as Record<string, never>

function makeAttachment(overrides: Partial<AttachmentInput> = {}): AttachmentInput {
  return {
    partKey: "1",
    fileName: "Акт сверки.pdf",
    contentType: "application/pdf",
    size: PDF_BYTES.length,
    sha256: PDF_SHA,
    contentId: null,
    inline: false,
    scan: {
      status: "CLEAN",
      engine: "ClamAV",
      signature: null,
      scannedAt: "2026-12-20T09:15:00.000Z",
    },
    connectorState: "SEND",
    connectorReason: null,
    ...overrides,
  }
}

function makeMessage(overrides: {
  sourceKey?: string
  itemKey?: string
  messageId?: string | null
  subject?: string
  text?: string
  html?: string | null
  attachments?: AttachmentInput[]
} = {}): MessageRequest {
  const itemKey = overrides.itemKey ?? "AAMk-item-repair-1"
  return {
    schemaVersion: 1,
    connectorId: "uketro-lan-gw-01",
    source: { key: overrides.sourceKey ?? "exchange-uk", kind: "EXCHANGE_MAILBOX" },
    item: {
      key: itemKey,
      folder: "inbox",
      receivedAt: "2026-12-19T08:00:00.000Z",
      rawSha256: sha(`raw:${itemKey}`),
      rawSize: 4096,
    },
    message: {
      messageId: overrides.messageId === undefined ? "<repair-1@tenant.example.ru>" : overrides.messageId,
      inReplyTo: null,
      references: [],
      date: "2026-12-19T07:59:00.000Z",
      subject: overrides.subject ?? "Акт сверки за декабрь",
      from: { address: "buh@tenant.example.ru", name: "Бухгалтерия" },
      replyTo: [],
      to: [{ address: "arenda@uketro.ru", name: "Аренда" }],
      cc: [],
      direction: "INBOUND",
      text: overrides.text ?? "Добрый день, направляем акт сверки.",
      html: overrides.html === undefined ? "<p>Добрый день, направляем акт сверки.</p>" : overrides.html,
      attachments: overrides.attachments ?? [makeAttachment()],
    },
  }
}

function post(body: MessageRequest) {
  return {
    request: new Request("https://p.test/api/ingest/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    params: noParams,
  }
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

function setup(t: test.TestContext) {
  const root = mkdtempSync(path.join(tmpdir(), "mail-repair-unit-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const memory = createMemoryIngestRepository()
  const completed: string[] = []
  const handlers = createIngestHandlers({
    repo: memory.repo,
    blobs: createFsBlobStore(() => root),
    now: () => new Date("2026-12-20T09:20:00.000Z"),
    onMessageComplete: async (messageId) => {
      completed.push(messageId)
    },
  })
  return { root, memory, handlers, completed }
}

test("ремонт вложения scanStatus=ERROR → CLEAN: postMessage запрашивает upload, putBlob сохраняет блоб, lookup подтверждает COMPLETE, повтор — no-op", async (t) => {
  const { root, memory, handlers } = setup(t)

  // 1. Первичный приём до починки ClamAV: вложение упало с ERROR, блоб не загружался.
  const initial = makeMessage({
    attachments: [
      makeAttachment({
        scan: { status: "ERROR", engine: "ClamAV", signature: null, scannedAt: "2026-12-19T08:00:05.000Z" },
        connectorState: "REJECTED",
        connectorReason: "SCAN_FAILED",
      }),
    ],
  })
  const firstRes = await handlers.postMessage(post(initial))
  assert.equal(firstRes.status, 201)
  const firstBody = messageResponseSchema.parse(await firstRes.json())
  assert.equal(firstBody.state, "COMPLETE")
  assert.deepEqual(firstBody.uploads, [])
  assert.deepEqual(firstBody.attachments, [{ partKey: "1", state: "REJECTED", reason: "SCAN_FAILED" }])
  assert.equal(memory.blobs.size, 0)

  const originalMessage = memory.messages.get(firstBody.id)!
  const originalSubject = originalMessage.subject
  const originalText = originalMessage.text
  const originalHtml = originalMessage.htmlSanitized

  // 2. Повторный приход того же письма (sourceKey, itemKey) после починки ClamAV --stream.
  // Специально меняем subject/text во входящем payload, чтобы проверить, что тело/тема НЕ перезаписываются.
  const repairedPayload = makeMessage({
    subject: "Изменённая тема не должна перезаписать существующую",
    text: "Изменённый текст не должен перезаписать существующий",
    html: "<p>Изменённый HTML</p>",
    attachments: [
      makeAttachment({
        scan: { status: "CLEAN", engine: "ClamAV-stream", signature: null, scannedAt: "2026-12-20T09:15:00.000Z" },
        connectorState: "SEND",
        connectorReason: null,
      }),
    ],
  })
  const repairRes = await handlers.postMessage(post(repairedPayload))
  assert.equal(repairRes.status, 200)
  const repairBody = messageResponseSchema.parse(await repairRes.json())
  assert.equal(repairBody.id, firstBody.id, "MailMessage.id не меняется")
  assert.equal(repairBody.duplicate, true)
  assert.equal(repairBody.state, "RECEIVING")
  assert.deepEqual(repairBody.uploads, [{ sha256: PDF_SHA, size: PDF_BYTES.length }])
  assert.deepEqual(repairBody.attachments, [{ partKey: "1", state: "AWAITING_UPLOAD", reason: null }])

  // 3. Коннектор загружает бинарник через PUT /blobs/[sha256] — без 409 BLOB_NOT_EXPECTED.
  const putRes = await handlers.putBlob(put(PDF_SHA, PDF_BYTES))
  assert.equal(putRes.status, 200)
  assert.deepEqual(await putRes.json(), { sha256: PDF_SHA, stored: true, accepted: 1, rejected: 0 })
  assert.equal(existsSync(path.join(root, "mail", PDF_SHA.slice(0, 2), PDF_SHA)), true)
  assert.deepEqual(readFileSync(path.join(root, "mail", PDF_SHA.slice(0, 2), PDF_SHA)), PDF_BYTES)
  assert.equal(memory.blobs.get(PDF_SHA)?.detectedType, "pdf")

  // 4. Коннектор подтверждает через GET /messages/lookup.
  const lookupRes = await handlers.lookupMessage(lookup(initial.source.key, initial.item.key))
  assert.equal(lookupRes.status, 200)
  const lookupBody = lookupResponseSchema.parse(await lookupRes.json())
  assert.equal(lookupBody.found, true)
  if (lookupBody.found) {
    assert.equal(lookupBody.id, firstBody.id)
    assert.equal(lookupBody.state, "COMPLETE")
    assert.deepEqual(lookupBody.uploads, [])
    assert.deepEqual(lookupBody.attachments, [{ partKey: "1", state: "STORED", reason: null }])
  }

  // Проверяем сохранность полей письма и обновлённые метаданные вложения.
  const storedMessage = memory.messages.get(firstBody.id)!
  assert.equal(storedMessage.subject, originalSubject)
  assert.equal(storedMessage.text, originalText)
  assert.equal(storedMessage.htmlSanitized, originalHtml)
  assert.equal(storedMessage.attachments[0].scanStatus, "CLEAN")
  assert.equal(storedMessage.attachments[0].scanEngine, "ClamAV-stream")
  assert.equal(storedMessage.attachments[0].detectedType, "pdf")
  assert.equal(storedMessage.attachments[0].state, "STORED")
  assert.equal(storedMessage.attachments[0].reason, null)
  assert.equal(storedMessage.attachments[0].scannedAt?.toISOString(), "2026-12-20T09:15:00.000Z")

  // 5. Повторный прогон после ремонта — 100% no-op (uploads: [], 0 изменений).
  let repairCalls = 0
  const spyRepo = {
    ...memory.repo,
    repairAttachments: async (...args: Parameters<typeof memory.repo.repairAttachments>) => {
      repairCalls += 1
      return memory.repo.repairAttachments(...args)
    },
  }
  const spyHandlers = createIngestHandlers({ repo: spyRepo, blobs: createFsBlobStore(() => root) })
  const repeatRes = await spyHandlers.postMessage(post(repairedPayload))
  assert.equal(repeatRes.status, 200)
  const repeatBody = messageResponseSchema.parse(await repeatRes.json())
  assert.equal(repeatBody.id, firstBody.id)
  assert.equal(repeatBody.duplicate, true)
  assert.equal(repeatBody.state, "COMPLETE")
  assert.deepEqual(repeatBody.uploads, [])
  assert.equal(repairCalls, 0, "для полностью отремонтированного письма repairAttachments не вызывается")
})

test("ремонт сохраняет нетронутыми уже CLEAN+STORED вложения и ремонтирует только NOT_SCANNED/ERROR", async (t) => {
  const { handlers, memory } = setup(t)

  // Первично: вложение 1 — CLEAN (загрузим блоб), вложение 2 — NOT_SCANNED (без блоба).
  const first = makeMessage({
    itemKey: "mixed-item-1",
    messageId: "<mixed-1@tenant.example.ru>",
    attachments: [
      makeAttachment({
        partKey: "1",
        fileName: "logo.png",
        contentType: "image/png",
        size: PNG_BYTES.length,
        sha256: PNG_SHA,
        scan: { status: "CLEAN", engine: "OldClamAV", signature: null, scannedAt: "2026-12-18T10:00:00.000Z" },
      }),
      makeAttachment({
        partKey: "2",
        fileName: "Счёт.pdf",
        contentType: "application/pdf",
        size: PDF_BYTES.length,
        sha256: PDF_SHA,
        scan: { status: "NOT_SCANNED", engine: null, signature: null, scannedAt: null },
        connectorState: "REJECTED",
        connectorReason: "NOT_SCANNED",
      }),
    ],
  })
  const created = messageResponseSchema.parse(await (await handlers.postMessage(post(first))).json())
  assert.deepEqual(created.uploads, [{ sha256: PNG_SHA, size: PNG_BYTES.length }])
  assert.equal((await handlers.putBlob(put(PNG_SHA, PNG_BYTES))).status, 200)

  // Повтор: оба вложения CLEAN с новым движком; вложение 1 не должно трогаться, вложение 2 должно запроситься.
  const second = makeMessage({
    itemKey: "mixed-item-1",
    messageId: "<mixed-1@tenant.example.ru>",
    attachments: [
      makeAttachment({
        partKey: "1",
        fileName: "logo.png",
        contentType: "image/png",
        size: PNG_BYTES.length,
        sha256: PNG_SHA,
        scan: { status: "CLEAN", engine: "NewClamAV", signature: null, scannedAt: "2026-12-20T12:00:00.000Z" },
      }),
      makeAttachment({
        partKey: "2",
        fileName: "Счёт.pdf",
        contentType: "application/pdf",
        size: PDF_BYTES.length,
        sha256: PDF_SHA,
        scan: { status: "CLEAN", engine: "NewClamAV", signature: null, scannedAt: "2026-12-20T12:00:00.000Z" },
      }),
    ],
  })
  const repaired = messageResponseSchema.parse(await (await handlers.postMessage(post(second))).json())
  assert.equal(repaired.state, "RECEIVING")
  assert.deepEqual(repaired.uploads, [{ sha256: PDF_SHA, size: PDF_BYTES.length }])

  const msg = memory.messages.get(created.id)!
  assert.equal(msg.attachments[0].scanEngine, "OldClamAV", "уже CLEAN+STORED вложение не перезаписывается")
  assert.equal(msg.attachments[0].scannedAt?.toISOString(), "2026-12-18T10:00:00.000Z")
  assert.equal(msg.attachments[1].scanEngine, "NewClamAV")
  assert.equal(msg.attachments[1].state, "AWAITING_UPLOAD")

  assert.equal((await handlers.putBlob(put(PDF_SHA, PDF_BYTES))).status, 200)
  assert.equal(msg.state, "COMPLETE")
  assert.equal(msg.attachments[1].state, "STORED")
  assert.equal(msg.attachments[1].detectedType, "pdf")
})

test("ремонт при уже существующем MailBlob сразу переводит вложение в STORED без повторного upload", async (t) => {
  const { handlers, memory } = setup(t)

  // Другое письмо уже загрузило тот же PDF-блоб.
  const other = makeMessage({ itemKey: "other-item", messageId: "<other@tenant.example.ru>" })
  await handlers.postMessage(post(other))
  await handlers.putBlob(put(PDF_SHA, PDF_BYTES))
  assert.equal(memory.blobs.has(PDF_SHA), true)

  // Целевое письмо ранее принято с scanStatus=ERROR.
  const broken = makeMessage({
    itemKey: "target-item",
    messageId: "<target@tenant.example.ru>",
    attachments: [
      makeAttachment({
        scan: { status: "ERROR", engine: "ClamAV", signature: null, scannedAt: "2026-12-19T08:00:00.000Z" },
        connectorState: "REJECTED",
        connectorReason: "SCAN_FAILED",
      }),
    ],
  })
  const created = messageResponseSchema.parse(await (await handlers.postMessage(post(broken))).json())
  assert.equal(created.attachments[0].state, "REJECTED")

  // Повторный прогон: блоб уже есть → сразу STORED, uploads пустой, письмо остаётся COMPLETE.
  const repaired = messageResponseSchema.parse(
    await (
      await handlers.postMessage(
        post(makeMessage({ itemKey: "target-item", messageId: "<target@tenant.example.ru>" })),
      )
    ).json(),
  )
  assert.equal(repaired.id, created.id)
  assert.equal(repaired.duplicate, true)
  assert.equal(repaired.state, "COMPLETE")
  assert.deepEqual(repaired.uploads, [])
  assert.deepEqual(repaired.attachments, [{ partKey: "1", state: "STORED", reason: null }])
  assert.equal(memory.messages.get(created.id)!.attachments[0].detectedType, "pdf")
})

test("ремонт учитывает INFECTED (QUARANTINED), политику типов (TYPE_NOT_ALLOWED) и повторный ERROR (no-op)", async (t) => {
  const { handlers, memory } = setup(t)

  const initial = makeMessage({
    itemKey: "policy-item",
    messageId: "<policy@tenant.example.ru>",
    attachments: [
      makeAttachment({
        partKey: "1",
        fileName: "eicar.pdf",
        size: EICAR_BYTES.length,
        sha256: EICAR_SHA,
        scan: { status: "ERROR", engine: "ClamAV", signature: null, scannedAt: "2026-12-19T08:00:00.000Z" },
        connectorState: "REJECTED",
        connectorReason: "SCAN_FAILED",
      }),
      makeAttachment({
        partKey: "2",
        fileName: "setup.exe",
        contentType: "application/octet-stream",
        size: EXE_BYTES.length,
        sha256: EXE_SHA,
        scan: { status: "ERROR", engine: "ClamAV", signature: null, scannedAt: "2026-12-19T08:00:00.000Z" },
        connectorState: "REJECTED",
        connectorReason: "SCAN_FAILED",
      }),
      makeAttachment({
        partKey: "3",
        fileName: "still-failing.pdf",
        size: PDF2_BYTES.length,
        sha256: PDF2_SHA,
        scan: { status: "ERROR", engine: "ClamAV", signature: null, scannedAt: "2026-12-19T08:00:00.000Z" },
        connectorState: "REJECTED",
        connectorReason: "SCAN_FAILED",
      }),
    ],
  })
  const created = messageResponseSchema.parse(await (await handlers.postMessage(post(initial))).json())

  const retry = makeMessage({
    itemKey: "policy-item",
    messageId: "<policy@tenant.example.ru>",
    attachments: [
      makeAttachment({
        partKey: "1",
        fileName: "eicar.pdf",
        size: EICAR_BYTES.length,
        sha256: EICAR_SHA,
        scan: { status: "INFECTED", engine: "ClamAV", signature: "Eicar-Signature", scannedAt: "2026-12-20T09:15:00.000Z" },
        connectorState: "QUARANTINED",
        connectorReason: "INFECTED",
      }),
      makeAttachment({
        partKey: "2",
        fileName: "setup.exe",
        contentType: "application/octet-stream",
        size: EXE_BYTES.length,
        sha256: EXE_SHA,
        scan: { status: "CLEAN", engine: "ClamAV", signature: null, scannedAt: "2026-12-20T09:15:00.000Z" },
        connectorState: "SEND",
        connectorReason: null,
      }),
      makeAttachment({
        partKey: "3",
        fileName: "still-failing.pdf",
        size: PDF2_BYTES.length,
        sha256: PDF2_SHA,
        scan: { status: "ERROR", engine: "ClamAV", signature: null, scannedAt: "2026-12-20T09:15:00.000Z" },
        connectorState: "REJECTED",
        connectorReason: "SCAN_FAILED",
      }),
    ],
  })
  const body = messageResponseSchema.parse(await (await handlers.postMessage(post(retry))).json())
  assert.equal(body.state, "COMPLETE")
  assert.deepEqual(body.uploads, [])
  assert.deepEqual(body.attachments, [
    { partKey: "1", state: "QUARANTINED", reason: "INFECTED" },
    { partKey: "2", state: "REJECTED", reason: "TYPE_NOT_ALLOWED" },
    { partKey: "3", state: "REJECTED", reason: "SCAN_FAILED" },
  ])
  const msg = memory.messages.get(created.id)!
  assert.equal(msg.attachments[0].scanStatus, "INFECTED")
  assert.equal(msg.attachments[0].scanSignature, "Eicar-Signature")
  assert.equal(msg.attachments[1].scanStatus, "CLEAN")
  assert.equal(msg.attachments[2].scanStatus, "ERROR")
})

test("ремонт срабатывает и при совпадении письма по dedupKey (другой source/itemKey, тот же Message-ID и состав)", async (t) => {
  const { handlers, memory } = setup(t)

  const initial = makeMessage({
    sourceKey: "exchange-uk",
    itemKey: "orig-item-1",
    messageId: "<dedup-repair@tenant.example.ru>",
    attachments: [
      makeAttachment({
        scan: { status: "ERROR", engine: "ClamAV", signature: null, scannedAt: "2026-12-19T08:00:00.000Z" },
        connectorState: "REJECTED",
        connectorReason: "SCAN_FAILED",
      }),
    ],
  })
  const first = messageResponseSchema.parse(await (await handlers.postMessage(post(initial))).json())

  // То же письмо пришло под другим itemKey (например, перемещено в другую папку).
  const moved = makeMessage({
    sourceKey: "exchange-uk",
    itemKey: "moved-item-2",
    messageId: "<dedup-repair@tenant.example.ru>",
    attachments: [makeAttachment()],
  })
  const repaired = messageResponseSchema.parse(await (await handlers.postMessage(post(moved))).json())
  assert.equal(repaired.id, first.id)
  assert.equal(repaired.duplicate, true)
  assert.equal(repaired.state, "RECEIVING")
  assert.deepEqual(repaired.uploads, [{ sha256: PDF_SHA, size: PDF_BYTES.length }])
  assert.equal(memory.messages.size, 1)
  assert.equal(memory.origins.length, 2)

  assert.equal((await handlers.putBlob(put(PDF_SHA, PDF_BYTES))).status, 200)
  const confirmed = lookupResponseSchema.parse(await (await handlers.lookupMessage(lookup("exchange-uk", "moved-item-2"))).json())
  assert.equal(confirmed.found, true)
  if (confirmed.found) {
    assert.equal(confirmed.id, first.id)
    assert.equal(confirmed.state, "COMPLETE")
    assert.deepEqual(confirmed.uploads, [])
  }
})

test("matchAttachmentsForRepair сопоставляет вложения по sha256/contentId/имени/размеру даже при сдвиге partKey", () => {
  const existing: MessageAttachmentView[] = [
    {
      id: "att-1",
      partKey: "1",
      fileName: "inline.png",
      contentId: "<img001@tenant.ru>",
      scanStatus: "NOT_SCANNED",
      state: "REJECTED",
      reason: "NOT_SCANNED",
      sha256: PNG_SHA,
      size: PNG_BYTES.length,
    },
    {
      id: "att-2",
      partKey: "2",
      fileName: "Акт.pdf",
      contentId: null,
      scanStatus: "ERROR",
      state: "REJECTED",
      reason: "SCAN_FAILED",
      sha256: sha("placeholder"),
      size: PDF_BYTES.length,
    },
  ]
  const incoming: AttachmentInput[] = [
    makeAttachment({ partKey: "1", fileName: "Акт.pdf", size: PDF_BYTES.length, sha256: PDF_SHA }),
    makeAttachment({
      partKey: "2",
      fileName: "renamed.png",
      contentType: "image/png",
      contentId: "img001@tenant.ru",
      size: PNG_BYTES.length,
      sha256: PNG_SHA,
    }),
  ]
  const matched = matchAttachmentsForRepair(existing, incoming)
  assert.equal(matched.get("att-1")?.sha256, PNG_SHA, "inline совпал по sha256 + contentId несмотря на сдвиг partKey")
  assert.equal(matched.get("att-2")?.sha256, PDF_SHA, "PDF совпал по имени + размеру несмотря на сдвиг partKey и старый sha256")
})

test("createPrismaIngestRepository.repairAttachments применяет безопасный WHERE-фильтр и не трогает triageStatus/MailLink/subject", async () => {
  const attachmentUpdates: unknown[] = []
  const messageUpdates: unknown[] = []
  let awaitingCount = 1

  const fakeTx = {
    mailAttachment: {
      updateMany: async (args: unknown) => {
        attachmentUpdates.push(args)
        return { count: 1 }
      },
      count: async () => awaitingCount,
    },
    mailMessage: {
      updateMany: async (args: unknown) => {
        messageUpdates.push(args)
        return { count: 1 }
      },
      findUnique: async () => ({ state: "COMPLETE", completedAt: new Date("2026-12-19T08:01:00.000Z") }),
      findUniqueOrThrow: async () => ({
        id: "msg-1",
        state: awaitingCount > 0 ? "RECEIVING" : "COMPLETE",
        attachments: [
          {
            id: "att-1",
            partKey: "1",
            fileName: "Акт.pdf",
            contentId: null,
            scanStatus: "CLEAN",
            state: awaitingCount > 0 ? "AWAITING_UPLOAD" : "STORED",
            reason: null,
            sha256: PDF_SHA,
            size: PDF_BYTES.length,
          },
        ],
      }),
    },
  }

  const fakePrisma = {
    $transaction: async <T>(fn: (tx: typeof fakeTx) => Promise<T>) => fn(fakeTx),
  } as unknown as PrismaClient

  const repo = createPrismaIngestRepository(fakePrisma)
  const res = await repo.repairAttachments("msg-1", [
    {
      id: "att-1",
      detectedType: null,
      size: PDF_BYTES.length,
      sha256: PDF_SHA,
      scanStatus: "CLEAN",
      scanEngine: "ClamAV",
      scanSignature: null,
      scannedAt: new Date("2026-12-20T09:15:00.000Z"),
      state: "AWAITING_UPLOAD",
      reason: null,
    },
  ])

  assert.equal(res.completed, false)
  assert.equal(res.message.state, "RECEIVING")
  assert.equal(attachmentUpdates.length, 1)
  assert.deepEqual((attachmentUpdates[0] as { where: unknown }).where, {
    id: "att-1",
    messageId: "msg-1",
    scanStatus: { in: ["ERROR", "NOT_SCANNED"] },
    state: { not: "STORED" },
  })
  assert.deepEqual(messageUpdates, [
    {
      where: { id: "msg-1", state: "COMPLETE" },
      data: { state: "RECEIVING" },
    },
  ])

  // Когда все вложения сразу перешли в STORED (awaitingCount = 0), MailMessage вообще не обновляется, если оно уже COMPLETE.
  attachmentUpdates.length = 0
  messageUpdates.length = 0
  awaitingCount = 0
  const instant = await repo.repairAttachments("msg-1", [
    {
      id: "att-1",
      detectedType: "pdf",
      size: PDF_BYTES.length,
      sha256: PDF_SHA,
      scanStatus: "CLEAN",
      scanEngine: "ClamAV",
      scanSignature: null,
      scannedAt: new Date("2026-12-20T09:15:00.000Z"),
      state: "STORED",
      reason: null,
    },
  ])
  assert.equal(instant.completed, false)
  assert.equal(instant.message.state, "COMPLETE")
  assert.deepEqual(messageUpdates, [], "уже COMPLETE письмо не перезаписывается при мгновенном ремонте")
})
