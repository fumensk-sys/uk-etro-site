import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"
import { createFsBlobStore } from "../../lib/mail/ingest/blob-store"
import { createIngestHandlers } from "../../lib/mail/ingest/handlers"
import { createPrismaIngestRepository } from "../../lib/mail/ingest/prisma-repository"
import { lookupResponseSchema, messageResponseSchema, type AttachmentInput, type MessageRequest } from "../../lib/mail/ingest/schema"
import { matchMessage } from "../../lib/mail/read/matching"

// Интеграционный тест на PostgreSQL: безопасная идемпотентная догрузка вложений,
// ранее принятых со статусом scanStatus = ERROR / NOT_SCANNED и без MailBlob,
// с сохранением MailMessage.id, MailLink, MailTenantPublication, triageStatus и уже CLEAN-вложений.
const prisma = new PrismaClient()
const tag = `mail-repair-${Date.now()}`
const sourceKey = `repair-src-${Date.now()}`

const PDF_BYTES = Buffer.from(`%PDF-1.4\n% ${tag}\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n`)
const PDF_SHA = createHash("sha256").update(PDF_BYTES).digest("hex")

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]),
  Buffer.from(tag),
])
const PNG_SHA = createHash("sha256").update(PNG_BYTES).digest("hex")

const sha = (value: string) => createHash("sha256").update(value).digest("hex")
const noParams = {} as Record<string, never>

let uploadDir = ""
let previousUploadDir: string | undefined
let counterpartyId = ""
const createdMessageIds: string[] = []

let handlers: ReturnType<typeof createIngestHandlers>

function post(body: MessageRequest) {
  return {
    request: new Request("https://uketro.test/api/ingest/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    params: noParams,
  }
}

function put(hash: string, body: Buffer) {
  return {
    request: new Request(`https://uketro.test/api/ingest/v1/blobs/${hash}`, {
      method: "PUT",
      body: new Uint8Array(body),
      headers: { "content-length": String(body.length), "content-type": "application/octet-stream" },
    }),
    params: { sha256: hash },
  }
}

function lookup(source: string, item: string) {
  const url = new URL("https://uketro.test/api/ingest/v1/messages/lookup")
  url.searchParams.set("source", source)
  url.searchParams.set("item", item)
  return { request: new Request(url), params: noParams }
}

function makeRequest(itemKey: string, messageId: string, attachments: AttachmentInput[]): MessageRequest {
  return {
    schemaVersion: 1,
    connectorId: "uketro-lan-gw-01",
    source: { key: sourceKey, kind: "EXCHANGE_MAILBOX" },
    item: {
      key: itemKey,
      folder: "inbox",
      receivedAt: "2026-12-19T08:00:00.000Z",
      rawSha256: sha(`raw:${tag}:${itemKey}`),
      rawSize: 4096,
    },
    message: {
      messageId,
      inReplyTo: null,
      references: [],
      date: "2026-12-19T07:59:00.000Z",
      subject: `Договор аренды ${tag}`,
      from: { address: `buh-${tag}@client.example.ru`, name: "Бухгалтерия" },
      replyTo: [],
      to: [{ address: "arenda@uketro.ru", name: "Аренда" }],
      cc: [],
      direction: "INBOUND",
      text: `Исходный текст письма ${tag}`,
      html: `<p>Исходный HTML ${tag}</p>`,
      attachments,
    },
  }
}

before(async () => {
  previousUploadDir = process.env.UPLOAD_DIR
  uploadDir = await mkdtemp(path.join(tmpdir(), "mail-repair-itest-"))
  process.env.UPLOAD_DIR = uploadDir

  const cp = await prisma.counterparty.create({
    data: { name: `ООО Ремонт Вложений ${tag}`, emails: [`buh-${tag}@client.example.ru`], phones: [] },
  })
  counterpartyId = cp.id

  handlers = createIngestHandlers({
    repo: createPrismaIngestRepository(prisma),
    blobs: createFsBlobStore(() => uploadDir),
    onMessageComplete: async (messageId) => {
      await matchMessage(prisma, messageId, ["uketro.ru"])
    },
  })
})

after(async () => {
  if (createdMessageIds.length > 0) {
    await prisma.mailTenantPublication.deleteMany({ where: { messageId: { in: createdMessageIds } } })
    await prisma.mailLink.deleteMany({ where: { messageId: { in: createdMessageIds } } })
    await prisma.mailMessage.deleteMany({ where: { id: { in: createdMessageIds } } })
  }
  await prisma.mailSource.deleteMany({ where: { key: sourceKey } })
  await prisma.mailBlob.deleteMany({ where: { sha256: { in: [PDF_SHA, PNG_SHA] } } })
  if (counterpartyId) {
    await prisma.counterparty.deleteMany({ where: { id: counterpartyId } })
  }
  await prisma.$disconnect()
  if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR
  else process.env.UPLOAD_DIR = previousUploadDir
  if (uploadDir) await rm(uploadDir, { recursive: true, force: true })
})

test("PG: ремонт ERROR-вложения сохраняет MailMessage.id, MailLink, MailTenantPublication, triageStatus и уже CLEAN-вложение", async () => {
  const itemKey = `item-primary-${tag}`
  const messageIdHeader = `<primary-${tag}@client.example.ru>`

  // 1. Первичный приём: часть 1 — CLEAN PNG (загрузится), часть 2 — ERROR PDF (без блоба).
  const initial = makeRequest(itemKey, messageIdHeader, [
    {
      partKey: "1",
      fileName: "logo.png",
      contentType: "image/png",
      size: PNG_BYTES.length,
      sha256: PNG_SHA,
      contentId: "<logo@client.example.ru>",
      inline: true,
      scan: { status: "CLEAN", engine: "ClamAV-old", signature: null, scannedAt: "2026-12-19T08:00:01.000Z" },
      connectorState: "SEND",
      connectorReason: null,
    },
    {
      partKey: "2",
      fileName: "Счёт.pdf",
      contentType: "application/pdf",
      size: PDF_BYTES.length,
      sha256: PDF_SHA,
      contentId: null,
      inline: false,
      scan: { status: "ERROR", engine: "ClamAV-old", signature: null, scannedAt: "2026-12-19T08:00:02.000Z" },
      connectorState: "REJECTED",
      connectorReason: "SCAN_FAILED",
    },
  ])
  const firstRes = await handlers.postMessage(post(initial))
  assert.equal(firstRes.status, 201)
  const firstBody = messageResponseSchema.parse(await firstRes.json())
  createdMessageIds.push(firstBody.id)
  assert.equal(firstBody.state, "RECEIVING")
  assert.deepEqual(firstBody.uploads, [{ sha256: PNG_SHA, size: PNG_BYTES.length }])

  const pngPut = await handlers.putBlob(put(PNG_SHA, PNG_BYTES))
  assert.equal(pngPut.status, 200)

  // После загрузки PNG письмо стало COMPLETE и автоматически привязалось к контрагенту.
  const beforeRepair = await prisma.mailMessage.findUniqueOrThrow({
    where: { id: firstBody.id },
    include: {
      attachments: { orderBy: { partKey: "asc" } },
      links: true,
    },
  })
  assert.equal(beforeRepair.state, "COMPLETE")
  assert.equal(beforeRepair.triageStatus, "MATCHED")
  assert.equal(beforeRepair.links.length, 1)
  assert.equal(beforeRepair.links[0].counterpartyId, counterpartyId)
  assert.equal(beforeRepair.attachments[0].state, "STORED")
  assert.equal(beforeRepair.attachments[1].state, "REJECTED")
  assert.equal(beforeRepair.attachments[1].scanStatus, "ERROR")
  assert.equal(beforeRepair.attachments[1].detectedType, null)
  assert.equal(await prisma.mailBlob.findUnique({ where: { sha256: PDF_SHA } }), null)

  // Создаём публикацию арендатору — убедимся, что она остаётся нетронутой.
  const publication = await prisma.mailTenantPublication.create({
    data: {
      messageId: firstBody.id,
      counterpartyId,
      includeBody: true,
      excerpt: "Фрагмент письма",
      attachmentIds: [beforeRepair.attachments[0].id],
    },
  })
  const originalCompletedAt = beforeRepair.completedAt?.getTime()
  const cleanAttachmentUpdatedAt = beforeRepair.attachments[0].updatedAt.getTime()

  // 2. Повторный приход через postMessage уже со статусом CLEAN на оба вложения.
  const replay = makeRequest(itemKey, messageIdHeader, [
    {
      partKey: "1",
      fileName: "logo.png",
      contentType: "image/png",
      size: PNG_BYTES.length,
      sha256: PNG_SHA,
      contentId: "<logo@client.example.ru>",
      inline: true,
      scan: { status: "CLEAN", engine: "ClamAV-stream", signature: null, scannedAt: "2026-12-20T10:00:00.000Z" },
      connectorState: "SEND",
      connectorReason: null,
    },
    {
      partKey: "2",
      fileName: "Счёт.pdf",
      contentType: "application/pdf",
      size: PDF_BYTES.length,
      sha256: PDF_SHA,
      contentId: null,
      inline: false,
      scan: { status: "CLEAN", engine: "ClamAV-stream", signature: null, scannedAt: "2026-12-20T10:00:01.000Z" },
      connectorState: "SEND",
      connectorReason: null,
    },
  ])
  const repairRes = await handlers.postMessage(post(replay))
  assert.equal(repairRes.status, 200)
  const repairBody = messageResponseSchema.parse(await repairRes.json())
  assert.equal(repairBody.id, firstBody.id)
  assert.equal(repairBody.duplicate, true)
  assert.equal(repairBody.state, "RECEIVING")
  assert.deepEqual(repairBody.uploads, [{ sha256: PDF_SHA, size: PDF_BYTES.length }])
  assert.deepEqual(repairBody.attachments, [
    { partKey: "1", state: "STORED", reason: null },
    { partKey: "2", state: "AWAITING_UPLOAD", reason: null },
  ])

  // 3. putBlob сохраняет PDF на диск в UPLOAD_DIR/mail/, создаёт MailBlob и возвращает письмо в COMPLETE.
  const pdfPut = await handlers.putBlob(put(PDF_SHA, PDF_BYTES))
  assert.equal(pdfPut.status, 200)
  assert.deepEqual(await pdfPut.json(), { sha256: PDF_SHA, stored: true, accepted: 1, rejected: 0 })

  const blobPath = path.join(uploadDir, "mail", PDF_SHA.slice(0, 2), PDF_SHA)
  assert.equal(existsSync(blobPath), true)
  assert.deepEqual(await readFile(blobPath), PDF_BYTES)

  const pdfBlob = await prisma.mailBlob.findUniqueOrThrow({ where: { sha256: PDF_SHA } })
  assert.equal(pdfBlob.detectedType, "pdf")
  assert.equal(pdfBlob.size, PDF_BYTES.length)
  assert.equal(pdfBlob.storageKey, `mail/${PDF_SHA.slice(0, 2)}/${PDF_SHA}`)

  // 4. lookup подтверждает COMPLETE и пустые uploads.
  const lookupRes = await handlers.lookupMessage(lookup(sourceKey, itemKey))
  assert.equal(lookupRes.status, 200)
  const lookupBody = lookupResponseSchema.parse(await lookupRes.json())
  assert.equal(lookupBody.found, true)
  if (lookupBody.found) {
    assert.equal(lookupBody.id, firstBody.id)
    assert.equal(lookupBody.state, "COMPLETE")
    assert.deepEqual(lookupBody.uploads, [])
    assert.deepEqual(lookupBody.attachments, [
      { partKey: "1", state: "STORED", reason: null },
      { partKey: "2", state: "STORED", reason: null },
    ])
  }

  // 5. Проверяем сохранность всех связей, публикаций, статуса разбора и неизменённого CLEAN-вложения.
  const afterRepair = await prisma.mailMessage.findUniqueOrThrow({
    where: { id: firstBody.id },
    include: {
      attachments: { orderBy: { partKey: "asc" } },
      links: true,
      tenantPublications: true,
    },
  })
  assert.equal(afterRepair.id, firstBody.id)
  assert.equal(afterRepair.state, "COMPLETE")
  assert.equal(afterRepair.triageStatus, "MATCHED")
  assert.equal(afterRepair.subject, `Договор аренды ${tag}`)
  assert.equal(afterRepair.text, `Исходный текст письма ${tag}`)
  assert.equal(afterRepair.completedAt?.getTime(), originalCompletedAt)
  assert.deepEqual(
    afterRepair.links.map((link) => ({ id: link.id, counterpartyId: link.counterpartyId, method: link.method })),
    beforeRepair.links.map((link) => ({ id: link.id, counterpartyId: link.counterpartyId, method: link.method })),
  )
  assert.equal(afterRepair.tenantPublications.length, 1)
  assert.equal(afterRepair.tenantPublications[0].id, publication.id)

  // Вложение 1 не трогалось
  assert.equal(afterRepair.attachments[0].scanEngine, "ClamAV-old")
  assert.equal(afterRepair.attachments[0].updatedAt.getTime(), cleanAttachmentUpdatedAt)

  // Вложение 2 отремонтировано
  assert.equal(afterRepair.attachments[1].scanStatus, "CLEAN")
  assert.equal(afterRepair.attachments[1].scanEngine, "ClamAV-stream")
  assert.equal(afterRepair.attachments[1].detectedType, "pdf")
  assert.equal(afterRepair.attachments[1].state, "STORED")
  assert.equal(afterRepair.attachments[1].reason, null)
  const repairedAttachmentUpdatedAt = afterRepair.attachments[1].updatedAt.getTime()

  // 6. Повторный прогон после ремонта — 100% no-op (uploads: [], 0 изменений в БД).
  const repeatRes = await handlers.postMessage(post(replay))
  assert.equal(repeatRes.status, 200)
  const repeatBody = messageResponseSchema.parse(await repeatRes.json())
  assert.equal(repeatBody.id, firstBody.id)
  assert.equal(repeatBody.duplicate, true)
  assert.equal(repeatBody.state, "COMPLETE")
  assert.deepEqual(repeatBody.uploads, [])

  const afterRepeat = await prisma.mailAttachment.findMany({
    where: { messageId: firstBody.id },
    orderBy: { partKey: "asc" },
    select: { updatedAt: true },
  })
  assert.equal(afterRepeat[0].updatedAt.getTime(), cleanAttachmentUpdatedAt)
  assert.equal(afterRepeat[1].updatedAt.getTime(), repairedAttachmentUpdatedAt)

  // 7. Второе письмо с тем же PDF-блобом (ранее NOT_SCANNED) ремонтируется мгновенно без upload.
  const secondItemKey = `item-shared-blob-${tag}`
  const secondMsgId = `<shared-${tag}@client.example.ru>`
  const secondInitial = makeRequest(secondItemKey, secondMsgId, [
    {
      partKey: "1",
      fileName: "Копия счёта.pdf",
      contentType: "application/pdf",
      size: PDF_BYTES.length,
      sha256: PDF_SHA,
      contentId: null,
      inline: false,
      scan: { status: "NOT_SCANNED", engine: null, signature: null, scannedAt: null },
      connectorState: "REJECTED",
      connectorReason: "NOT_SCANNED",
    },
  ])
  const secondCreated = messageResponseSchema.parse(await (await handlers.postMessage(post(secondInitial))).json())
  createdMessageIds.push(secondCreated.id)
  assert.equal(secondCreated.attachments[0].state, "REJECTED")

  const secondRepaired = messageResponseSchema.parse(
    await (
      await handlers.postMessage(
        post(
          makeRequest(secondItemKey, secondMsgId, [
            {
              partKey: "1",
              fileName: "Копия счёта.pdf",
              contentType: "application/pdf",
              size: PDF_BYTES.length,
              sha256: PDF_SHA,
              contentId: null,
              inline: false,
              scan: { status: "CLEAN", engine: "ClamAV-stream", signature: null, scannedAt: "2026-12-20T10:05:00.000Z" },
              connectorState: "SEND",
              connectorReason: null,
            },
          ]),
        ),
      )
    ).json(),
  )
  assert.equal(secondRepaired.id, secondCreated.id)
  assert.equal(secondRepaired.state, "COMPLETE")
  assert.deepEqual(secondRepaired.uploads, [])
  assert.deepEqual(secondRepaired.attachments, [{ partKey: "1", state: "STORED", reason: null }])
})
