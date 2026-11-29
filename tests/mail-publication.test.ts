import assert from "node:assert/strict"
import test from "node:test"
import type { PrismaClient } from "@prisma/client"
import { ApiError } from "../lib/api/errors"
import {
  downloadTenantPublishedAttachment,
  listTenantPublishedMail,
  publishMail,
  revokePublication,
} from "../lib/mail/read/publication"

// Сценарий 9 ТЗ + IDOR: публикация письма арендатору только явно, только проверенные вложения этого письма.

type Att = { id: string; messageId: string; state: string; scanStatus: string; fileName: string; size: number }
type Pub = {
  id: string
  messageId: string
  counterpartyId: string
  requestId: string | null
  includeBody: boolean
  excerpt: string | null
  comment: string | null
  attachmentIds: string[]
  publishedAt: Date
  revokedAt: Date | null
  revokedById: string | null
}

function fakeDb() {
  const audits: Array<{ action: string; entityId: string }> = []
  const attachments: Att[] = [
    { id: "a-clean", messageId: "m1", state: "STORED", scanStatus: "CLEAN", fileName: "akt.pdf", size: 10 },
    { id: "a-quar", messageId: "m1", state: "QUARANTINED", scanStatus: "INFECTED", fileName: "virus.exe", size: 5 },
    { id: "a-pending", messageId: "m1", state: "STORED", scanStatus: "NOT_SCANNED", fileName: "new.pdf", size: 5 },
    { id: "a-other", messageId: "m2", state: "STORED", scanStatus: "CLEAN", fileName: "other.pdf", size: 5 },
  ]
  const publications: Pub[] = []
  // Арендатор u-tenant владеет контрагентом c1; u-other — контрагентом c2.
  const portal: Record<string, string> = { c1: "u-tenant", c2: "u-other" }
  const db = {
    audits,
    publications,
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
    auditLog: { create: async ({ data }: { data: { action: string; entityId: string } }) => void audits.push(data) },
    mailMessage: { findFirst: async ({ where }: { where: { id: string } }) => (["m1", "m2"].includes(where.id) ? { id: where.id } : null) },
    mailLink: {
      findMany: async ({ where }: { where: { messageId: string } }) =>
        where.messageId === "m1" ? [{ counterpartyId: "c1", requestId: null }] : [{ counterpartyId: "c2", requestId: null }],
    },
    counterparty: {
      findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, portalUserId: portal[where.id] ?? null }),
    },
    mailAttachment: {
      findMany: async ({ where }: { where: { id: { in: string[] }; messageId: string } }) =>
        attachments.filter((item) => where.id.in.includes(item.id) && item.messageId === where.messageId),
      findFirst: async ({ where }: { where: { id: string; messageId: string; state: string; scanStatus: string } }) =>
        attachments.find(
          (item) => item.id === where.id && item.messageId === where.messageId && item.state === where.state && item.scanStatus === where.scanStatus,
        ) ?? null,
    },
    mailTenantPublication: {
      create: async ({ data }: { data: Omit<Pub, "id" | "publishedAt" | "revokedAt" | "revokedById"> }) => {
        const row: Pub = { id: `p${publications.length + 1}`, publishedAt: new Date("2026-11-23T10:00:00Z"), revokedAt: null, revokedById: null, ...data }
        publications.push(row)
        return { ...row, counterparty: { name: "ООО Ромашка" } }
      },
      findFirst: async ({ where }: { where: { id: string; messageId?: string; counterparty?: { portalUserId: string }; attachmentIds?: { has: string }; revokedAt?: null } }) =>
        publications.find(
          (row) =>
            row.id === where.id &&
            (where.messageId === undefined || row.messageId === where.messageId) &&
            (where.revokedAt === undefined || row.revokedAt === null) &&
            (!where.counterparty || portal[row.counterpartyId] === where.counterparty.portalUserId) &&
            (!where.attachmentIds || row.attachmentIds.includes(where.attachmentIds.has)),
        ) ?? null,
      updateMany: async ({ where, data }: { where: { id: string }; data: { revokedAt: Date; revokedById: string } }) => {
        const row = publications.find((item) => item.id === where.id && item.revokedAt === null)
        if (!row) return { count: 0 }
        Object.assign(row, data)
        return { count: 1 }
      },
      findMany: async ({ where }: { where: { counterparty: { portalUserId: string } } }) =>
        publications
          .filter((row) => row.revokedAt === null && portal[row.counterpartyId] === where.counterparty.portalUserId)
          .map((row) => ({
            id: row.id,
            includeBody: row.includeBody,
            excerpt: row.excerpt,
            attachmentIds: row.attachmentIds,
            publishedAt: row.publishedAt,
            message: {
              subject: "Акт сверки",
              text: "Полный текст письма",
              // Как в запросе: where STORED + CLEAN применяет БД; фильтр по опубликованным — сервис.
              attachments: attachments.filter((item) => item.messageId === row.messageId && item.state === "STORED" && item.scanStatus === "CLEAN"),
            },
          })),
    },
  }
  return db
}

const officer = { id: "u-officer", role: "CONTRACT_OFFICER" }
const asDb = (db: ReturnType<typeof fakeDb>) => db as unknown as PrismaClient
const base = { counterpartyId: "c1", includeBody: false, attachmentIds: [] as string[] }

async function code(promise: Promise<unknown>): Promise<{ status: number; code: string }> {
  try {
    await promise
  } catch (error) {
    if (error instanceof ApiError) return { status: error.status, code: error.code }
    throw error
  }
  throw new Error("ожидалась ошибка ApiError")
}

test("scenario 9: nothing is visible until published; published tenant sees only chosen text and clean files", async () => {
  const db = fakeDb()
  const tenant = { id: "u-tenant", role: "TENANT" }
  assert.deepEqual((await listTenantPublishedMail(asDb(db), tenant)).items, [])

  await publishMail(asDb(db), officer, "m1", { ...base, customExcerpt: "Просим подписать акт", attachmentIds: ["a-clean"], comment: "внутреннее" })
  const { items } = await listTenantPublishedMail(asDb(db), tenant)
  assert.equal(items.length, 1)
  assert.equal(items[0]!.text, "Просим подписать акт")
  assert.deepEqual(items[0]!.attachments.map((item) => item.id), ["a-clean"])
  const serialized = JSON.stringify(items)
  assert.ok(!serialized.includes("внутреннее"), "внутренний комментарий не должен уходить арендатору")
  assert.ok(!serialized.includes("Полный текст"), "при выдержке полный текст не публикуется")
  assert.ok(!serialized.includes("virus.exe") && !serialized.includes("new.pdf"))
  assert.equal(db.audits.filter((item) => item.action === "mail.publish").length, 1)

  // Тело письма без отметки не публикуется: только вложение.
  await publishMail(asDb(db), officer, "m1", { ...base, attachmentIds: ["a-clean"] })
  const second = (await listTenantPublishedMail(asDb(db), tenant)).items
  assert.equal(second[1]!.text, null)

  // Отзыв: пропадает у арендатора, пишется в аудит; повторный отзыв — 409.
  await revokePublication(asDb(db), officer, "m1", "p1")
  assert.equal((await listTenantPublishedMail(asDb(db), tenant)).items.length, 1)
  assert.equal(db.audits.filter((item) => item.action === "mail.unpublish").length, 1)
  assert.deepEqual(await code(revokePublication(asDb(db), officer, "m1", "p1")), { status: 409, code: "ALREADY_REVOKED" })
})

test("quarantined and unscanned attachments are rejected with 409 ATTACHMENT_NOT_AVAILABLE", async () => {
  const db = fakeDb()
  for (const id of ["a-quar", "a-pending"]) {
    assert.deepEqual(await code(publishMail(asDb(db), officer, "m1", { ...base, attachmentIds: ["a-clean", id] })), {
      status: 409,
      code: "ATTACHMENT_NOT_AVAILABLE",
    })
  }
  assert.equal(db.publications.length, 0)
})

test("IDOR: attachment of another message is 404; nothing-to-publish and unlinked counterparty are rejected", async () => {
  const db = fakeDb()
  assert.deepEqual(await code(publishMail(asDb(db), officer, "m1", { ...base, attachmentIds: ["a-other"] })), { status: 404, code: "NOT_FOUND" })
  assert.deepEqual(await code(publishMail(asDb(db), officer, "m1", base)), { status: 400, code: "NOTHING_TO_PUBLISH" })
  assert.deepEqual(await code(publishMail(asDb(db), officer, "m1", { ...base, counterpartyId: "c2", includeBody: true })), {
    status: 400,
    code: "COUNTERPARTY_NOT_LINKED",
  })
  assert.equal(db.publications.length, 0)
})

test("only ADMIN and CONTRACT_OFFICER publish; master, tenant and employee get 404", async () => {
  const db = fakeDb()
  for (const role of ["EMPLOYEE", "DEPT_HEAD", "TENANT"]) {
    assert.deepEqual(await code(publishMail(asDb(db), { id: "x", role }, "m1", { ...base, includeBody: true })), { status: 404, code: "NOT_FOUND" }, role)
  }
  await publishMail(asDb(db), { id: "a", role: "ADMIN" }, "m1", { ...base, includeBody: true })
  assert.equal(db.publications.length, 1)
})

test("another tenant and non-tenant roles get 404 for list and attachment download", async () => {
  const db = fakeDb()
  await publishMail(asDb(db), officer, "m1", { ...base, attachmentIds: ["a-clean"] })
  const stranger = { id: "u-other", role: "TENANT" }
  assert.deepEqual((await listTenantPublishedMail(asDb(db), stranger)).items, [])
  assert.deepEqual(await code(downloadTenantPublishedAttachment(asDb(db), stranger, "p1", "a-clean")), { status: 404, code: "NOT_FOUND" })
  // Мастер и сотрудник не арендаторы.
  for (const role of ["EMPLOYEE", "DEPT_HEAD", "CONTRACT_OFFICER"]) {
    const actor = { id: "u-tenant", role }
    assert.deepEqual(await code(listTenantPublishedMail(asDb(db), actor)), { status: 404, code: "NOT_FOUND" }, role)
    assert.deepEqual(await code(downloadTenantPublishedAttachment(asDb(db), actor, "p1", "a-clean")), { status: 404, code: "NOT_FOUND" }, role)
  }
  // Неопубликованное (чистое, но не отмеченное) вложение и вложение из чужого письма не скачать даже владельцу.
  const owner = { id: "u-tenant", role: "TENANT" }
  assert.deepEqual(await code(downloadTenantPublishedAttachment(asDb(db), owner, "p1", "a-other")), { status: 404, code: "NOT_FOUND" })
  // После отзыва владелец тоже получает 404.
  await revokePublication(asDb(db), officer, "m1", "p1")
  assert.deepEqual(await code(downloadTenantPublishedAttachment(asDb(db), owner, "p1", "a-clean")), { status: 404, code: "NOT_FOUND" })
})
