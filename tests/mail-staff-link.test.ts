import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import type { PrismaClient } from "@prisma/client"
import {
  DIRECTION_LABELS,
  resolveTriageBadge,
  type MailLinkView,
} from "../components/mail/mail-shared"
import { ApiError } from "../lib/api/errors"
import { linkMail, listMail, listMailLinkTargets, unlinkMail } from "../lib/mail/read/service"

type StoredLink = {
  id: string
  messageId: string
  counterpartyId: string | null
  requestId: string | null
  staffUserId: string | null
  departmentId: string | null
  method: "AUTO" | "MANUAL"
  createdAt: Date
}

function makeFakeMailDb() {
  const messages = new Map<string, { id: string; state: "COMPLETE"; triageStatus: "UNMATCHED" | "MATCHED" | "AMBIGUOUS" }>([
    ["m-internal", { id: "m-internal", state: "COMPLETE", triageStatus: "UNMATCHED" }],
  ])
  const staff = new Map([
    [
      "u-emp",
      {
        id: "u-emp",
        firstName: "Иван",
        lastName: "Петров",
        email: "petrov@uketro.ru",
        role: "EMPLOYEE",
        isActive: true,
        department: { id: "d-maint", name: "Служба эксплуатации" },
      },
    ],
    [
      "u-tenant",
      {
        id: "u-tenant",
        firstName: "Олег",
        lastName: "Сидоров",
        email: "tenant@romashka.ru",
        role: "TENANT",
        isActive: true,
        department: null,
      },
    ],
  ])
  const departments = new Map([
    ["d-maint", { id: "d-maint", name: "Служба эксплуатации", kind: "MAINTENANCE", email: "expl@uketro.ru", isActive: true }],
  ])
  const links: StoredLink[] = []
  const audits: Array<{ action: string; entityId: string; after: unknown }> = []
  let lastWhere: unknown = null

  const hydrate = (row: StoredLink) => ({
    id: row.id,
    method: row.method,
    createdAt: row.createdAt,
    counterparty: null,
    request: null,
    staffUser: row.staffUserId ? staff.get(row.staffUserId) ?? null : null,
    department: row.departmentId ? departments.get(row.departmentId) ?? null : null,
  })

  const db = {
    messages,
    links,
    audits,
    get lastWhere() {
      return lastWhere
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(db),
    auditLog: {
      create: async ({ data }: { data: { action: string; entityId: string; after: unknown } }) => {
        audits.push(data)
      },
    },
    mailMessage: {
      findFirst: async ({ where }: { where: { id: string; state?: string } }) => messages.get(where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: { triageStatus: "UNMATCHED" | "MATCHED" } }) => {
        const msg = messages.get(where.id)!
        msg.triageStatus = data.triageStatus
        return msg
      },
      findMany: async ({ where }: { where: unknown }) => {
        lastWhere = where
        return []
      },
      count: async () => 0,
    },
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => staff.get(where.id) ?? null,
      findMany: async () => [...staff.values()].filter((u) => u.role !== "TENANT"),
    },
    department: {
      findUnique: async ({ where }: { where: { id: string } }) => departments.get(where.id) ?? null,
      findMany: async () => [...departments.values()],
    },
    mailLink: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        return (
          links.find((row) => {
            if (where.id && row.id !== where.id) return false
            if (where.messageId && row.messageId !== where.messageId) return false
            if ("staffUserId" in where && row.staffUserId !== where.staffUserId) return false
            if ("departmentId" in where && row.departmentId !== where.departmentId) return false
            if ("counterpartyId" in where && row.counterpartyId !== where.counterpartyId) return false
            if ("requestId" in where && row.requestId !== where.requestId) return false
            return true
          }) ?? null
        )
      },
      create: async ({ data }: { data: Omit<StoredLink, "id" | "createdAt"> }) => {
        const row: StoredLink = {
          id: `link-${links.length + 1}`,
          createdAt: new Date("2026-12-08T12:00:00Z"),
          ...data,
        }
        links.push(row)
        return hydrate(row)
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const index = links.findIndex((row) => row.id === where.id)
        if (index >= 0) links.splice(index, 1)
      },
      count: async ({ where }: { where: { messageId: string; OR?: Array<Record<string, { not: null }>> } }) => {
        return links.filter((row) => {
          if (row.messageId !== where.messageId) return false
          if (!where.OR) return true
          return Boolean(row.counterpartyId || row.staffUserId || row.departmentId)
        }).length
      },
    },
  }
  return db
}

async function expectApiError(promise: Promise<unknown>, status: number, code: string) {
  await assert.rejects(
    promise,
    (error: unknown) => error instanceof ApiError && error.status === status && error.code === code,
  )
}

test("привязка внутреннего письма к сотруднику и подразделению УК переводит его в MATCHED и выводит из очереди", async () => {
  const db = makeFakeMailDb()
  const officer = { id: "u-officer", role: "CONTRACT_OFFICER" }

  // Арендатора нельзя привязать как сотрудника УК.
  await expectApiError(
    linkMail(db as unknown as PrismaClient, officer, "m-internal", { staffUserId: "u-tenant" }),
    400,
    "INVALID_STAFF_ROLE",
  )

  // Привязка к сотруднику + подразделению за один вызов создаёт обе связи и снимает статус UNMATCHED.
  const first = await linkMail(db as unknown as PrismaClient, officer, "m-internal", {
    staffUserId: "u-emp",
    departmentId: "d-maint",
  })
  assert.equal(first.staffUser?.id, "u-emp")
  assert.equal(db.links.length, 2)
  assert.equal(db.messages.get("m-internal")?.triageStatus, "MATCHED")
  assert.equal(db.audits.length, 1)
  assert.equal(db.audits[0]?.action, "mail.link")

  // Повторная привязка тех же целей отклоняется 409 ALREADY_LINKED.
  await expectApiError(
    linkMail(db as unknown as PrismaClient, officer, "m-internal", { staffUserId: "u-emp" }),
    409,
    "ALREADY_LINKED",
  )

  // Отвязка только сотрудника оставляет письмо MATCHED, пока есть связь с подразделением.
  const firstUnlink = await unlinkMail(db as unknown as PrismaClient, officer, "m-internal", db.links[0]!.id, "Переводим на подразделение")
  assert.equal(firstUnlink.triageStatus, null)
  assert.equal(db.messages.get("m-internal")?.triageStatus, "MATCHED")

  // Отвязка последней связи с подразделением возвращает письмо в очередь (UNMATCHED).
  const secondUnlink = await unlinkMail(db as unknown as PrismaClient, officer, "m-internal", db.links[0]!.id, "Ошибочная привязка")
  assert.equal(secondUnlink.triageStatus, "UNMATCHED")
  assert.equal(db.messages.get("m-internal")?.triageStatus, "UNMATCHED")
})

test("фильтр очереди internal_staff и справочник сотрудников/подразделений УК соблюдают RBAC", async () => {
  const db = makeFakeMailDb()
  const admin = { id: "u-admin", role: "ADMIN" }
  const officer = { id: "u-officer", role: "CONTRACT_OFFICER" }

  await listMail(db as unknown as PrismaClient, officer, { triage: "internal_staff" }, { skip: 0, take: 20 })
  assert.ok(JSON.stringify(db.lastWhere).includes("staffUserId"))
  assert.ok(JSON.stringify(db.lastWhere).includes("departmentId"))

  const staffTargets = await listMailLinkTargets(db as unknown as PrismaClient, officer, { kind: "staff" })
  assert.equal(staffTargets.items.length, 1)
  const deptTargets = await listMailLinkTargets(db as unknown as PrismaClient, admin, { kind: "department" })
  assert.equal(deptTargets.items.length, 1)

  for (const role of ["EMPLOYEE", "DEPT_HEAD", "TENANT"]) {
    await expectApiError(
      listMailLinkTargets(db as unknown as PrismaClient, { id: "x", role }, { kind: "staff" }),
      404,
      "NOT_FOUND",
    )
  }
})

test("шапка письма: направление «Внутри УК» и видимость «Скрыто от арендатора» не дублируют друг друга", () => {
  assert.equal(DIRECTION_LABELS.INTERNAL, "Внутри УК")
  const staffOnlyLinks: MailLinkView[] = [
    {
      id: "l1",
      method: "MANUAL",
      createdAt: "2026-12-08T10:00:00Z",
      counterparty: null,
      request: null,
      staffUser: { id: "u-emp", firstName: "Иван", lastName: "Петров", email: "petrov@uketro.ru", role: "EMPLOYEE" },
    },
  ]
  assert.deepEqual(resolveTriageBadge("MATCHED", staffOnlyLinks), {
    statusKey: "mail_staff_linked",
    label: "Привязано в УК",
  })
  assert.deepEqual(resolveTriageBadge("UNMATCHED", []), {
    statusKey: "mail_unmatched",
    label: "Без привязки",
  })

  const cardSource = readFileSync(join(process.cwd(), "components/mail/message-card.tsx"), "utf8")
  assert.match(cardSource, /label="Скрыто от арендатора"/)
  assert.doesNotMatch(cardSource, /status="mail_internal" label="Внутреннее"/)
})
