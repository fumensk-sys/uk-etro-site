import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"
import type { Actor } from "../../lib/api/with-auth"

// Сценарии 8 и 12 ТЗ: письма связываются с контрагентом по подтверждённому контакту или цепочке,
// неоднозначные — в очередь разбора; читать письма и вложения могут только ADMIN и договорной отдел;
// HTML повторно очищается; вложения — только проверенные, без исполнения в браузере; связи — в журнале.
const prisma = new PrismaClient()
const tag = `mail-${Date.now()}`
const ids: Record<string, string> = {}
const actors: Record<string, Actor> = {}
const ENV = { UKETRO_FEATURE_MAIL: "true" }
let uploadDir = ""
let previousUploadDir: string | undefined

let routes: ReturnType<typeof import("../../lib/mail/read/routes").createMailRoutes>

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>

async function raw(handler: unknown, actor: string, options: { method?: string; body?: unknown; params?: Record<string, string>; query?: string } = {}) {
  const request = new Request(`https://uketro.test/api/mail/messages${options.query ?? ""}`, {
    method: options.method ?? (options.body === undefined ? "GET" : "POST"),
    headers: { "x-test-actor": actor, "content-type": "application/json" },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  return (handler as Handler)(request, { params: Promise.resolve(options.params ?? {}) })
}

async function call(handler: unknown, actor: string, options: Parameters<typeof raw>[2] = {}) {
  const response = await raw(handler, actor, options)
  return { status: response.status, body: (await response.json()) as Record<string, any> }
}

async function message(key: string, data: { from: string; to?: string[]; messageId?: string; inReplyTo?: string; html?: string; direction?: "INBOUND" | "OUTBOUND" }) {
  const row = await prisma.mailMessage.create({
    data: {
      dedupKey: `${tag}-${key}`,
      messageId: data.messageId ?? `<${key}.${tag}@example.test>`,
      inReplyTo: data.inReplyTo ?? null,
      references: data.inReplyTo ? [data.inReplyTo] : [],
      sentAt: new Date("2026-11-10T05:00:00Z"),
      subject: `Письмо ${key} ${tag}`,
      fromAddress: data.from,
      direction: data.direction ?? "INBOUND",
      text: `Текст письма ${key}`,
      htmlSanitized: data.html ?? null,
      state: "COMPLETE",
      participants: {
        create: [
          { role: "FROM", address: data.from, position: 0 },
          ...(data.to ?? ["office@uketro.ru"]).map((address, index) => ({ role: "TO" as const, address, position: index + 1 })),
        ],
      },
    },
  })
  ids[key] = row.id
  return row
}

before(async () => {
  previousUploadDir = process.env.UPLOAD_DIR
  uploadDir = await mkdtemp(path.join(tmpdir(), "mail-read-"))
  process.env.UPLOAD_DIR = uploadDir
  for (const [key, role] of [["admin", "ADMIN"], ["officer", "CONTRACT_OFFICER"], ["head", "DEPT_HEAD"], ["emp", "EMPLOYEE"], ["tenant", "TENANT"]] as const) {
    const user = await prisma.user.create({
      data: { email: `${key}-${tag}@itest.local`, password: "x", firstName: key, lastName: "Т", phone: "+70000000000", role },
    })
    ids[key] = user.id
    actors[key] = { id: user.id, role, email: user.email, firstName: key, lastName: "Т", departmentId: null, sessionId: "s" }
  }
  const { createMailRoutes } = await import("../../lib/mail/read/routes")
  routes = createMailRoutes({ env: ENV, client: prisma, loadActor: async (request) => actors[request.headers.get("x-test-actor") ?? ""] ?? null })

  ids.cpA = (await prisma.counterparty.create({ data: { name: `ООО Альфа ${tag}`, emails: [`A@Client-${tag}.ru`], phones: [] } })).id
  ids.cpB = (await prisma.counterparty.create({ data: { name: `ООО Бета ${tag}`, emails: [], phones: [] } })).id
  for (const counterpartyId of [ids.cpA, ids.cpB]) {
    await prisma.counterpartyContact.create({ data: { counterpartyId, fullName: "Общий бухгалтер", emails: [`shared@x-${tag}.ru`], phones: [] } })
  }

  await message("known", { from: `a@client-${tag}.ru` })
  await message("shared", { from: `shared@x-${tag}.ru` })
  await message("stranger", { from: `nobody@y-${tag}.ru` })
  await message("reply", { from: `new@z-${tag}.ru`, inReplyTo: `<known.${tag}@example.test>` })
  await message("internal", {
    from: "boss@uketro.ru",
    to: ["office@uketro.ru"],
    direction: "OUTBOUND",
    html: '<p>Привет</p><script>alert(1)</script><img src="https://tracker.example/x.png"><a href="javascript:alert(2)">x</a>',
  })

  // Вложения: проверенное PDF, проверенное SVG (активное содержимое) и в карантине.
  const blobs: Record<string, Buffer> = { pdf: Buffer.from("%PDF-1.4 test"), svg: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>') }
  for (const [kind, bytes] of Object.entries(blobs)) {
    const sha256 = createHash("sha256").update(bytes).digest("hex")
    const storageKey = `mail/${sha256.slice(0, 2)}/${sha256}`
    await mkdir(path.join(uploadDir, "mail", sha256.slice(0, 2)), { recursive: true })
    await writeFile(path.join(uploadDir, ...storageKey.split("/")), bytes)
    await prisma.mailBlob.upsert({ where: { sha256 }, create: { sha256, size: bytes.length, detectedType: kind === "pdf" ? "application/pdf" : "image/svg+xml", storageKey }, update: {} })
    ids[`blob-${kind}`] = sha256
  }
  const attachment = (partKey: string, fileName: string, type: string, sha256: string, state: "STORED" | "QUARANTINED", scanStatus: "CLEAN" | "INFECTED") =>
    prisma.mailAttachment.create({
      data: { messageId: ids.known, partKey, fileName, declaredType: type, detectedType: type, size: 10, sha256, scanStatus, state },
    })
  ids.attPdf = (await attachment("1", "акт сверки.pdf", "application/pdf", ids["blob-pdf"], "STORED", "CLEAN")).id
  ids.attSvg = (await attachment("2", "logo.svg", "image/svg+xml", ids["blob-svg"], "STORED", "CLEAN")).id
  ids.attBad = (await attachment("3", "invoice.exe", "application/x-msdownload", ids["blob-pdf"], "QUARANTINED", "INFECTED")).id
})

after(async () => {
  const userIds = ["admin", "officer", "head", "emp", "tenant"].map((key) => ids[key])
  await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } })
  await prisma.mailMessage.deleteMany({ where: { dedupKey: { startsWith: tag } } })
  await prisma.mailBlob.deleteMany({ where: { sha256: { in: [ids["blob-pdf"], ids["blob-svg"]] } } })
  await prisma.counterparty.deleteMany({ where: { id: { in: [ids.cpA, ids.cpB] } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.$disconnect()
  if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR
  else process.env.UPLOAD_DIR = previousUploadDir
  await rm(uploadDir, { recursive: true, force: true })
})

test("matching: confirmed contact, thread, ambiguous and unknown senders; repeat run changes nothing", async () => {
  const { matchMessage } = await import("../../lib/mail/read/matching")
  const domains = ["uketro.ru"]
  // Порядок важен: ответ наследует связь исходного письма.
  for (const key of ["known", "shared", "stranger", "reply", "internal"]) await matchMessage(prisma, ids[key], domains)
  const rows = await prisma.mailMessage.findMany({
    where: { dedupKey: { startsWith: tag } },
    select: { dedupKey: true, triageStatus: true, links: { select: { counterpartyId: true, method: true } } },
  })
  const byKey = Object.fromEntries(rows.map((row) => [row.dedupKey.slice(tag.length + 1), row]))
  assert.equal(byKey.known.triageStatus, "MATCHED")
  assert.deepEqual(byKey.known.links, [{ counterpartyId: ids.cpA, method: "AUTO" }])
  assert.equal(byKey.reply.triageStatus, "MATCHED", "ответ в цепочке связан с тем же контрагентом")
  assert.deepEqual(byKey.reply.links.map((link) => link.counterpartyId), [ids.cpA])
  assert.equal(byKey.shared.triageStatus, "AMBIGUOUS", "контакт двух организаций — ручной разбор")
  assert.equal(byKey.shared.links.length, 0)
  assert.equal(byKey.stranger.triageStatus, "UNMATCHED")
  assert.equal(byKey.internal.triageStatus, "UNMATCHED", "свои адреса не основание для связи")

  for (const key of ["known", "shared"]) assert.equal(await matchMessage(prisma, ids[key], domains), null)
  assert.equal(await prisma.mailLink.count({ where: { messageId: ids.known } }), 1)
})

test("only ADMIN and the contracts department read mail; others get 404", async () => {
  for (const actor of ["emp", "head", "tenant"]) {
    assert.equal((await call(routes.list, actor)).status, 404, actor)
    assert.equal((await call(routes.get, actor, { params: { id: ids.known } })).status, 404, actor)
    assert.equal((await raw(routes.attachment, actor, { params: { id: ids.known, attachmentId: ids.attPdf } })).status, 404, actor)
    assert.equal((await call(routes.link, actor, { params: { id: ids.stranger }, body: { counterpartyId: ids.cpB } })).status, 404, actor)
  }
  assert.equal((await call(routes.list, "nobody")).status, 401)
  const history = await call(routes.list, "officer", { query: `?counterpartyId=${ids.cpA}` })
  assert.equal(history.status, 200)
  assert.deepEqual(history.body.items.map((item: { id: string }) => item.id).sort(), [ids.known, ids.reply].sort())
  assert.equal(history.body.items.find((item: { id: string }) => item.id === ids.known).attachmentsCount, 3)

  const queue = await call(routes.list, "admin", { query: `?triage=queue&q=${encodeURIComponent(tag)}` })
  assert.deepEqual(queue.body.items.map((item: { id: string }) => item.id).sort(), [ids.shared, ids.stranger, ids.internal].sort())
  const search = await call(routes.list, "admin", { query: `?q=${encodeURIComponent("акт сверки")}` })
  assert.ok(search.body.items.some((item: { id: string }) => item.id === ids.known), "поиск по имени вложения")
})

test("message card: HTML sanitized again on output, thread, attachment availability", async () => {
  const card = await call(routes.get, "admin", { params: { id: ids.internal } })
  assert.equal(card.status, 200)
  const html: string = card.body.message.html
  assert.doesNotMatch(html, /<script|javascript:|tracker\.example/i)
  assert.equal(card.body.message.externalImagesBlocked, true)

  const known = await call(routes.get, "officer", { params: { id: ids.known } })
  assert.deepEqual(known.body.message.thread.map((item: { id: string }) => item.id), [ids.reply])
  const attachments = Object.fromEntries(known.body.message.attachments.map((item: { id: string; downloadable: boolean }) => [item.id, item.downloadable]))
  assert.deepEqual(attachments, { [ids.attPdf]: true, [ids.attSvg]: true, [ids.attBad]: false })
  assert.equal((await call(routes.get, "admin", { params: { id: "missing-id" } })).status, 404)
})

test("attachments: clean file downloads with safe headers, SVG never as SVG, quarantine and foreign ids refused", async () => {
  const pdf = await raw(routes.attachment, "officer", { params: { id: ids.known, attachmentId: ids.attPdf } })
  assert.equal(pdf.status, 200)
  assert.equal(pdf.headers.get("x-content-type-options"), "nosniff")
  assert.match(pdf.headers.get("content-disposition") ?? "", /^attachment/)
  assert.match(pdf.headers.get("content-security-policy") ?? "", /sandbox/)
  assert.equal(Buffer.from(await pdf.arrayBuffer()).toString(), "%PDF-1.4 test")

  const svg = await raw(routes.attachment, "admin", { params: { id: ids.known, attachmentId: ids.attSvg }, query: "?inline=1" })
  assert.equal(svg.status, 200)
  assert.equal(svg.headers.get("content-type"), "application/octet-stream")
  assert.match(svg.headers.get("content-disposition") ?? "", /^attachment/)

  assert.equal((await raw(routes.attachment, "admin", { params: { id: ids.known, attachmentId: ids.attBad } })).status, 409)
  assert.equal((await raw(routes.attachment, "admin", { params: { id: ids.stranger, attachmentId: ids.attPdf } })).status, 404, "вложение чужого письма")

  const audit = await prisma.auditLog.count({ where: { action: "mail.attachment.download", actorId: { in: [ids.admin, ids.officer] } } })
  assert.equal(audit, 2)
})

test("counterparty card: registry read for ADMIN and contracts, 404 for others", async () => {
  const { createLeaseRoutes } = await import("../../lib/leases/routes")
  const leases = createLeaseRoutes({ client: prisma, loadActor: async (request) => actors[request.headers.get("x-test-actor") ?? ""] ?? null })
  for (const actor of ["emp", "head", "tenant"]) {
    assert.equal((await call(leases.getCounterparty, actor, { params: { id: ids.cpA } })).status, 404, actor)
    assert.equal((await call(leases.listCounterparties, actor)).status, 404, actor)
  }
  const card = await call(leases.getCounterparty, "officer", { params: { id: ids.cpA } })
  assert.equal(card.status, 200)
  assert.equal(card.body.counterparty.mailCount, 2)
  assert.equal(card.body.counterparty.contacts.length, 1)
  const list = await call(leases.listCounterparties, "admin", { query: `?q=${encodeURIComponent(`Альфа ${tag}`)}` })
  assert.deepEqual(list.body.items.map((item: { id: string }) => item.id), [ids.cpA])
  assert.equal((await call(leases.getCounterparty, "admin", { params: { id: "missing" } })).status, 404)
})

test("manual linking and unlinking are audited and move the message through the triage queue", async () => {
  const linked = await call(routes.link, "officer", { params: { id: ids.stranger }, body: { counterpartyId: ids.cpB } })
  assert.equal(linked.status, 201, JSON.stringify(linked.body))
  assert.equal(linked.body.link.method, "MANUAL")
  assert.equal((await prisma.mailMessage.findUnique({ where: { id: ids.stranger } }))?.triageStatus, "MATCHED")
  assert.equal((await call(routes.link, "officer", { params: { id: ids.stranger }, body: { counterpartyId: ids.cpB } })).status, 409)
  assert.equal((await call(routes.link, "officer", { params: { id: ids.stranger }, body: {} })).status, 400)

  const unlinked = await call(routes.unlink, "admin", { method: "DELETE", params: { id: ids.stranger, linkId: linked.body.link.id }, body: { reason: "Ошибочная привязка" } })
  assert.equal(unlinked.status, 200)
  assert.equal(unlinked.body.triageStatus, "UNMATCHED")

  const dismissed = await call(routes.triage, "admin", { method: "PATCH", params: { id: ids.internal }, body: { triageStatus: "DISMISSED", reason: "Внутренняя переписка" } })
  assert.equal(dismissed.status, 200)

  const actions = await prisma.auditLog.findMany({
    where: { entity: "MailMessage", entityId: { in: [ids.stranger, ids.internal] } },
    orderBy: { createdAt: "asc" },
    select: { action: true },
  })
  assert.deepEqual(actions.map((row) => row.action), ["mail.link", "mail.unlink", "mail.triage"])
})
