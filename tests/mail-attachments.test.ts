import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import type { PrismaClient } from "@prisma/client"
import { ApiError } from "../lib/api/errors"
import type { Actor } from "../lib/api/with-auth"
import { formatAttachmentTypeLabel, MAIL_ATTACHMENT_MIME, resolveMailAttachmentMime } from "../lib/mail/attachment-mime"
import { createMailRoutes } from "../lib/mail/read/routes"
import { resolveMailBlobPath } from "../lib/mail/read/service"

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex")

test("resolveMailAttachmentMime преобразует короткие токены сигнатур коннектора в корректные MIME-типы", () => {
  assert.equal(resolveMailAttachmentMime({ detectedType: "pdf", fileName: "счёт.pdf" }), MAIL_ATTACHMENT_MIME.pdf)
  assert.equal(resolveMailAttachmentMime({ detectedType: "jpeg", fileName: "фото.jpg" }), MAIL_ATTACHMENT_MIME.jpeg)
  assert.equal(resolveMailAttachmentMime({ detectedType: "png", fileName: "скан.png" }), MAIL_ATTACHMENT_MIME.png)
  assert.equal(
    resolveMailAttachmentMime({ detectedType: "ooxml", fileName: "договор.docx", declaredType: "application/octet-stream" }),
    MAIL_ATTACHMENT_MIME.docx,
  )
  assert.equal(
    resolveMailAttachmentMime({ detectedType: "ooxml", fileName: "реестр.xlsx", declaredType: "application/octet-stream" }),
    MAIL_ATTACHMENT_MIME.xlsx,
  )
  assert.equal(
    resolveMailAttachmentMime({ detectedType: "ole", fileName: "акт.xls", declaredType: "application/octet-stream" }),
    MAIL_ATTACHMENT_MIME.xls,
  )
  assert.equal(
    resolveMailAttachmentMime({ detectedType: "ole", fileName: "письмо.doc", declaredType: "application/octet-stream" }),
    MAIL_ATTACHMENT_MIME.doc,
  )
  // Активное содержимое никогда не повышается до безопасного inline-типа.
  assert.equal(
    resolveMailAttachmentMime({ detectedType: "image/svg+xml", fileName: "schema.svg" }),
    "image/svg+xml",
  )
  assert.equal(
    resolveMailAttachmentMime({ detectedType: "text/html; charset=utf-8", fileName: "index.html" }),
    "text/html",
  )
  assert.equal(formatAttachmentTypeLabel({ detectedType: "ooxml", fileName: "смета.xlsx" }), "Таблица (XLSX)")
  assert.equal(formatAttachmentTypeLabel({ detectedType: "ooxml", fileName: "договор.docx" }), "Документ (DOCX)")
  assert.equal(formatAttachmentTypeLabel({ detectedType: "pdf", fileName: "акт.pdf" }), "Документ PDF")
})

test("resolveMailBlobPath жёстко пресекает path traversal и выход за пределы UPLOAD_DIR/mail", async () => {
  const prevUploadDir = process.env.UPLOAD_DIR
  const root = await mkdtemp(path.join(tmpdir(), "mail-blob-path-"))
  process.env.UPLOAD_DIR = root
  try {
    const validSha = sha(Buffer.from("ok"))
    const validKey = `mail/${validSha.slice(0, 2)}/${validSha}`
    const resolved = resolveMailBlobPath(validKey)
    assert.equal(resolved, path.resolve(root, "mail", validSha.slice(0, 2), validSha))

    const attacks = [
      "../etc/passwd",
      "/etc/passwd",
      "stored/2026/01/secret.pdf",
      "mail/../stored/2026/01/secret.pdf",
      "mail/ab/../../secret.pdf",
      "mail\\..\\stored\\secret.pdf",
      "mail/ab\\..\\..\\secret.pdf",
      "mail/",
      "mail/.",
      "mail/ab/\0evil",
      "",
    ]
    for (const key of attacks) {
      assert.throws(
        () => resolveMailBlobPath(key),
        (err: unknown) => err instanceof ApiError && err.status === 404,
        `атака path traversal должна быть заблокирована: ${JSON.stringify(key)}`,
      )
    }
  } finally {
    if (prevUploadDir === undefined) delete process.env.UPLOAD_DIR
    else process.env.UPLOAD_DIR = prevUploadDir
    await rm(root, { recursive: true, force: true })
  }
})

test("GET /api/mail/messages/:id/attachments/:attachmentId: 200 + корректный Content-Type, RBAC, защита от path traversal и заражённых файлов", async () => {
  const prevUploadDir = process.env.UPLOAD_DIR
  const uploadDir = await mkdtemp(path.join(tmpdir(), "mail-att-route-"))
  process.env.UPLOAD_DIR = uploadDir

  try {
    const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n")
    const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
    const docxBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])
    const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')

    const pdfSha = sha(pdfBytes)
    const jpegSha = sha(jpegBytes)
    const docxSha = sha(docxBytes)
    const svgSha = sha(svgBytes)
    const traversalSha = sha(Buffer.from("traversal"))

    // Записываем легитимные blob-файлы в UPLOAD_DIR/mail/<2hex>/<sha> и секрет в соседний каталог stored/
    const putBlobFile = async (hash: string, bytes: Buffer) => {
      const storageKey = `mail/${hash.slice(0, 2)}/${hash}`
      await mkdir(path.join(uploadDir, "mail", hash.slice(0, 2)), { recursive: true })
      await writeFile(path.join(uploadDir, ...storageKey.split("/")), bytes)
      return storageKey
    }

    const blobs = new Map<string, { storageKey: string; size: number }>([
      [pdfSha, { storageKey: await putBlobFile(pdfSha, pdfBytes), size: pdfBytes.length }],
      [jpegSha, { storageKey: await putBlobFile(jpegSha, jpegBytes), size: jpegBytes.length }],
      [docxSha, { storageKey: await putBlobFile(docxSha, docxBytes), size: docxBytes.length }],
      [svgSha, { storageKey: await putBlobFile(svgSha, svgBytes), size: svgBytes.length }],
      [traversalSha, { storageKey: "mail/../stored/secret.pdf", size: 6 }],
    ])
    await mkdir(path.join(uploadDir, "stored"), { recursive: true })
    await writeFile(path.join(uploadDir, "stored", "secret.pdf"), Buffer.from("SECRET"))

    const attachments = [
      // Реальный сценарий боевого коннектора: detectedType — короткий токен "pdf", "jpeg", "ooxml"
      { id: "att-pdf", messageId: "m1", fileName: "Акт сверки.pdf", detectedType: "pdf", declaredType: "application/pdf", sha256: pdfSha, state: "STORED", scanStatus: "CLEAN" },
      { id: "att-jpg", messageId: "m1", fileName: "Фото счётчика.jpg", detectedType: "jpeg", declaredType: "image/jpeg", sha256: jpegSha, state: "STORED", scanStatus: "CLEAN" },
      { id: "att-docx", messageId: "m1", fileName: "Допсоглашение.docx", detectedType: "ooxml", declaredType: "application/octet-stream", sha256: docxSha, state: "STORED", scanStatus: "CLEAN" },
      { id: "att-svg", messageId: "m1", fileName: "icon.svg", detectedType: "image/svg+xml", declaredType: "image/svg+xml", sha256: svgSha, state: "STORED", scanStatus: "CLEAN" },
      { id: "att-infected", messageId: "m1", fileName: "virus.pdf", detectedType: "pdf", declaredType: "application/pdf", sha256: pdfSha, state: "QUARANTINED", scanStatus: "INFECTED" },
      { id: "att-unscanned", messageId: "m1", fileName: "wait.pdf", detectedType: "pdf", declaredType: "application/pdf", sha256: pdfSha, state: "AWAITING_UPLOAD", scanStatus: "NOT_SCANNED" },
      { id: "att-traversal", messageId: "m1", fileName: "leak.pdf", detectedType: "pdf", declaredType: "application/pdf", sha256: traversalSha, state: "STORED", scanStatus: "CLEAN" },
    ]

    const audits: Array<{ action: string; entityId: string }> = []
    const fakeDb = {
      mailAttachment: {
        findFirst: async ({ where }: { where: { id: string; messageId: string } }) =>
          attachments.find((item) => item.id === where.id && item.messageId === where.messageId) ?? null,
      },
      mailBlob: {
        findUnique: async ({ where }: { where: { sha256: string } }) => blobs.get(where.sha256) ?? null,
      },
      auditLog: {
        create: async ({ data }: { data: { action: string; entityId: string } }) => {
          audits.push(data)
        },
      },
    }

    const actors: Record<string, Actor> = {
      admin: { id: "u-admin", role: "ADMIN", email: "a@uketro.ru", firstName: "А", lastName: "Б", departmentId: null, sessionId: "s1" },
      officer: { id: "u-officer", role: "CONTRACT_OFFICER", email: "o@uketro.ru", firstName: "О", lastName: "Д", departmentId: null, sessionId: "s2" },
      employee: { id: "u-emp", role: "EMPLOYEE", email: "e@uketro.ru", firstName: "М", lastName: "С", departmentId: null, sessionId: "s3" },
      head: { id: "u-head", role: "DEPT_HEAD", email: "h@uketro.ru", firstName: "Р", lastName: "П", departmentId: null, sessionId: "s4" },
      tenant: { id: "u-ten", role: "TENANT", email: "t@client.ru", firstName: "А", lastName: "Р", departmentId: null, sessionId: "s5" },
    }

    const routes = createMailRoutes({
      env: { UKETRO_FEATURE_MAIL: "true" },
      client: fakeDb as unknown as PrismaClient,
      loadActor: async (request) => actors[request.headers.get("x-test-actor") ?? ""] ?? null,
    })

    const callAttachment = (actorKey: string, attachmentId: string, query = "") =>
      routes.attachment(
        new Request(`https://uketro.test/api/mail/messages/m1/attachments/${attachmentId}${query}`, {
          headers: actorKey ? { "x-test-actor": actorKey } : {},
        }),
        { params: Promise.resolve({ id: "m1", attachmentId }) },
      )

    // 1. PDF (detectedType="pdf") с ?inline=1 → 200, application/pdf, inline, nosniff, аудит
    const pdfInline = await callAttachment("officer", "att-pdf", "?inline=1")
    assert.equal(pdfInline.status, 200)
    assert.equal(pdfInline.headers.get("content-type"), "application/pdf")
    assert.match(pdfInline.headers.get("content-disposition") ?? "", /^inline;/)
    assert.equal(pdfInline.headers.get("x-content-type-options"), "nosniff")
    assert.equal(Buffer.from(await pdfInline.arrayBuffer()).toString("utf8"), pdfBytes.toString("utf8"))

    // 2. PDF без ?inline=1 → attachment
    const pdfDownload = await callAttachment("admin", "att-pdf")
    assert.equal(pdfDownload.status, 200)
    assert.equal(pdfDownload.headers.get("content-type"), "application/pdf")
    assert.match(pdfDownload.headers.get("content-disposition") ?? "", /^attachment;/)

    // 3. JPEG (detectedType="jpeg") с ?inline=1 → image/jpeg, inline
    const jpgInline = await callAttachment("admin", "att-jpg", "?inline=1")
    assert.equal(jpgInline.status, 200)
    assert.equal(jpgInline.headers.get("content-type"), "image/jpeg")
    assert.match(jpgInline.headers.get("content-disposition") ?? "", /^inline;/)

    // 4. DOCX (detectedType="ooxml") → валидный DOCX MIME, attachment
    const docxRes = await callAttachment("admin", "att-docx", "?inline=1")
    assert.equal(docxRes.status, 200)
    assert.equal(docxRes.headers.get("content-type"), MAIL_ATTACHMENT_MIME.docx)
    assert.match(docxRes.headers.get("content-disposition") ?? "", /^attachment;/)

    // 5. Активное содержимое SVG → application/octet-stream + attachment + sandbox даже при ?inline=1
    const svgRes = await callAttachment("admin", "att-svg", "?inline=1")
    assert.equal(svgRes.status, 200)
    assert.equal(svgRes.headers.get("content-type"), "application/octet-stream")
    assert.match(svgRes.headers.get("content-disposition") ?? "", /^attachment;/)
    assert.match(svgRes.headers.get("content-security-policy") ?? "", /sandbox/)

    // 6. RBAC: без сессии → 401; мастер, руководитель, арендатор → 404
    assert.equal((await callAttachment("", "att-pdf")).status, 401)
    for (const denied of ["employee", "head", "tenant"]) {
      assert.equal((await callAttachment(denied, "att-pdf")).status, 404, `роль ${denied} не должна получать вложение`)
    }

    // 7. Заражённый / непроверенный файл → 409 ATTACHMENT_NOT_AVAILABLE
    for (const blockedId of ["att-infected", "att-unscanned"]) {
      const blocked = await callAttachment("admin", blockedId)
      assert.equal(blocked.status, 409, blockedId)
      const payload = (await blocked.json()) as { code?: string }
      assert.equal(payload.code, "ATTACHMENT_NOT_AVAILABLE")
    }

    // 8. Path traversal в storageKey → 404, файл из stored/ не читается
    const leak = await callAttachment("admin", "att-traversal")
    assert.equal(leak.status, 404)

    // Аудит записан только для 5 успешных выдач
    assert.equal(audits.filter((item) => item.action === "mail.attachment.download").length, 5)
  } finally {
    if (prevUploadDir === undefined) delete process.env.UPLOAD_DIR
    else process.env.UPLOAD_DIR = prevUploadDir
    await rm(uploadDir, { recursive: true, force: true })
  }
})
