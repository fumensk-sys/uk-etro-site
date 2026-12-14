import assert from "node:assert/strict"
import test from "node:test"
import type { PrismaClient } from "@prisma/client"
import { resolveMailboxBadge } from "../components/mail/mail-shared"
import type { Actor } from "../lib/api/with-auth"
import { createMailRoutes } from "../lib/mail/read/routes"
import { listMail } from "../lib/mail/read/service"
import {
  formatUkStaffShortLabel,
  isExcludedTechnicalMailbox,
  resolveMailMailboxPreview,
  ukServiceMailboxShortLabel,
} from "../lib/mail/service-mailboxes"

test("короткие подписи служебных ящиков и список технических исключений", () => {
  assert.equal(ukServiceMailboxShortLabel("arenda@uketro.ru"), "Аренда")
  assert.equal(ukServiceMailboxShortLabel("  UK_ZAYAVKA@UKETRO.RU "), "Заявки")
  assert.equal(ukServiceMailboxShortLabel("51@uketro.ru"), "Приёмная")
  assert.equal(ukServiceMailboxShortLabel("info@uketro.ru"), "Общая почта")
  assert.equal(ukServiceMailboxShortLabel("noreply@uketro.ru"), "Уведомления")
  assert.equal(ukServiceMailboxShortLabel("employee@uketro.ru"), null)

  assert.equal(isExcludedTechnicalMailbox("connector-archive@uketro.ru"), true)
  assert.equal(isExcludedTechnicalMailbox("Connector-Archive@UKETRO.RU"), true)
  assert.equal(isExcludedTechnicalMailbox("arenda@uketro.ru"), false)
})

test("resolveMailMailboxPreview: служебные ящики, приоритет TO над CC и исключение connector-archive@uketro.ru", () => {
  const domains = ["uketro.ru"]

  assert.deepEqual(
    resolveMailMailboxPreview({
      direction: "INBOUND",
      fromAddress: "tenant@partner.ru",
      participants: [
        { role: "TO", address: "arenda@uketro.ru", name: null },
        { role: "CC", address: "uk_zayavka@uketro.ru", name: null },
      ],
      ownDomains: domains,
    }),
    {
      serviceMailbox: { address: "arenda@uketro.ru", label: "Аренда" },
      recipientPreview: null,
    },
  )

  assert.deepEqual(
    resolveMailMailboxPreview({
      direction: "INBOUND",
      fromAddress: "tenant@partner.ru",
      participants: [
        { role: "TO", address: "connector-archive@uketro.ru", name: "Архив" },
        { role: "TO", address: "external@partner.ru", name: null },
        { role: "CC", address: "UK_ZAYAVKA@uketro.ru", name: null },
      ],
      ownDomains: domains,
    }),
    {
      serviceMailbox: { address: "uk_zayavka@uketro.ru", label: "Заявки" },
      recipientPreview: null,
    },
  )

  assert.deepEqual(
    resolveMailMailboxPreview({
      direction: "INBOUND",
      fromAddress: "tenant@partner.ru",
      participants: [{ role: "TO", address: "51@uketro.ru", name: null }],
      ownDomains: domains,
    }),
    {
      serviceMailbox: { address: "51@uketro.ru", label: "Приёмная" },
      recipientPreview: null,
    },
  )

  // Только технический архивный ящик — ничего не показываем.
  assert.deepEqual(
    resolveMailMailboxPreview({
      direction: "INBOUND",
      fromAddress: "tenant@partner.ru",
      participants: [{ role: "TO", address: "connector-archive@uketro.ru", name: null }],
      ownDomains: domains,
    }),
    {
      serviceMailbox: null,
      recipientPreview: null,
    },
  )
})

test("resolveMailMailboxPreview: fallback на личного сотрудника УК (+N) и исходящие OUTBOUND", () => {
  const domains = ["uketro.ru"]

  // Прямое письмо сотрудникам УК + connector-archive в копии → берём первого сотрудника, +1 за второго, архив исключён.
  assert.deepEqual(
    resolveMailMailboxPreview({
      direction: "INBOUND",
      fromAddress: "client@tenant.ru",
      participants: [
        { role: "TO", address: "connector-archive@uketro.ru", name: "Архив" },
        { role: "TO", address: "ivanov@uketro.ru", name: "Иванов Алексей Сергеевич" },
        { role: "CC", address: "IVANOV@uketro.ru", name: "Иванов Алексей Сергеевич" },
        { role: "CC", address: "petrov@uketro.ru", name: "Петров Иван Петрович" },
      ],
      ownDomains: domains,
    }),
    {
      serviceMailbox: null,
      recipientPreview: {
        address: "ivanov@uketro.ru",
        label: "Иванов",
        extraCount: 1,
        addresses: ["ivanov@uketro.ru", "petrov@uketro.ru"],
      },
    },
  )

  // Без имени в заголовке — показываем адрес; запятая «Фамилия, Имя» — берём фамилию.
  assert.equal(formatUkStaffShortLabel(null, "s.smirnov@uketro.ru"), "s.smirnov@uketro.ru")
  assert.equal(formatUkStaffShortLabel("Смирнов, Сергей", "s.smirnov@uketro.ru"), "Смирнов")
  assert.equal(formatUkStaffShortLabel("Бухгалтерия УК ЭТРО", "buh@uketro.ru"), "Бухгалтерия УК ЭТРО")

  // Исходящее со служебного ящика УК.
  assert.deepEqual(
    resolveMailMailboxPreview({
      direction: "OUTBOUND",
      fromAddress: "arenda@uketro.ru",
      fromName: "Отдел аренды УК",
      participants: [{ role: "TO", address: "client@tenant.ru", name: null }],
      ownDomains: domains,
    }),
    {
      serviceMailbox: { address: "arenda@uketro.ru", label: "Аренда" },
      recipientPreview: null,
    },
  )

  assert.deepEqual(
    resolveMailMailboxPreview({
      direction: "OUTBOUND",
      fromAddress: "uk_zayavka@uketro.ru",
      participants: [{ role: "TO", address: "client@tenant.ru", name: null }],
      ownDomains: domains,
    }),
    {
      serviceMailbox: { address: "uk_zayavka@uketro.ru", label: "Заявки" },
      recipientPreview: null,
    },
  )

  // Исходящее с личного ящика сотрудника УК.
  assert.deepEqual(
    resolveMailMailboxPreview({
      direction: "OUTBOUND",
      fromAddress: "petrov@uketro.ru",
      fromName: "Петров Иван Сергеевич",
      participants: [{ role: "TO", address: "client@tenant.ru", name: null }],
      ownDomains: domains,
    }),
    {
      serviceMailbox: null,
      recipientPreview: {
        address: "petrov@uketro.ru",
        label: "Петров",
        extraCount: 0,
        addresses: ["petrov@uketro.ru"],
      },
    },
  )
})

test("resolveMailboxBadge формирует подписи и title для входящих, исходящих и сотрудников УК", () => {
  const inboundArenda = resolveMailboxBadge({
    direction: "INBOUND",
    serviceMailbox: { address: "arenda@uketro.ru", label: "Аренда" },
    recipientPreview: null,
  })
  assert.equal(inboundArenda?.prefix, "Кому")
  assert.equal(inboundArenda?.label, "Аренда")
  assert.equal(inboundArenda?.tone, "payment")
  assert.match(inboundArenda?.title ?? "", /arenda@uketro\.ru/)

  const inboundZayavka = resolveMailboxBadge({
    direction: "INBOUND",
    serviceMailbox: { address: "uk_zayavka@uketro.ru", label: "Заявки" },
    recipientPreview: null,
  })
  assert.equal(inboundZayavka?.prefix, "Кому")
  assert.equal(inboundZayavka?.label, "Заявки")
  assert.equal(inboundZayavka?.tone, "info")
  assert.match(inboundZayavka?.title ?? "", /uk_zayavka@uketro\.ru/)

  const outboundZayavka = resolveMailboxBadge({
    direction: "OUTBOUND",
    serviceMailbox: { address: "uk_zayavka@uketro.ru", label: "Заявки" },
    recipientPreview: null,
  })
  assert.equal(outboundZayavka?.prefix, "От")
  assert.equal(outboundZayavka?.label, "Заявки")
  assert.match(outboundZayavka?.title ?? "", /^Отправлено с ящика:.*uk_zayavka@uketro\.ru/)

  const staffFallback = resolveMailboxBadge({
    direction: "INBOUND",
    serviceMailbox: null,
    recipientPreview: {
      address: "ivanov@uketro.ru",
      label: "Иванов",
      extraCount: 2,
      addresses: ["ivanov@uketro.ru", "petrov@uketro.ru", "sidorov@uketro.ru"],
    },
  })
  assert.equal(staffFallback?.kind, "staff")
  assert.equal(staffFallback?.prefix, "Кому")
  assert.equal(staffFallback?.extraCount, 2)
  assert.equal(staffFallback?.variant, "outline")
  assert.match(staffFallback?.title ?? "", /petrov@uketro\.ru/)
})

type FakeMessageRow = {
  id: string
  messageId: string | null
  inReplyTo: string | null
  references: string[]
  subject: string
  fromAddress: string
  fromName: string | null
  sentAt: Date
  receivedAt: Date
  direction: "INBOUND" | "OUTBOUND" | "INTERNAL" | "UNKNOWN"
  triageStatus: "PENDING" | "MATCHED" | "AMBIGUOUS" | "UNMATCHED" | "DISMISSED"
  state: "COMPLETE"
  text: string
  _count: { attachments: number }
  links: []
  participants: Array<{ role: "FROM" | "TO" | "CC" | "REPLY_TO"; address: string; name: string | null }>
}

function matchesWhere(row: FakeMessageRow, where: Record<string, unknown>): boolean {
  if (Array.isArray(where.AND)) {
    return where.AND.every((clause) => matchesWhere(row, clause as Record<string, unknown>))
  }
  if (Array.isArray(where.OR)) {
    return where.OR.some((clause) => matchesWhere(row, clause as Record<string, unknown>))
  }
  if ("state" in where && row.state !== where.state) return false
  if ("id" in where) {
    const cond = where.id as { in?: string[] }
    if (Array.isArray(cond.in) && !cond.in.includes(row.id)) return false
  }
  if ("triageStatus" in where) {
    const cond = where.triageStatus as string | { in?: string[] }
    if (typeof cond === "string" && row.triageStatus !== cond) return false
    if (typeof cond === "object" && Array.isArray(cond.in) && !cond.in.includes(row.triageStatus)) return false
  }
  if ("fromAddress" in where) {
    const cond = where.fromAddress as { equals?: string }
    if (cond.equals && row.fromAddress.toLowerCase() !== cond.equals.toLowerCase()) return false
  }
  if ("participants" in where) {
    const some = (where.participants as { some?: { role?: { in?: string[] }; address?: { equals?: string } } }).some
    if (some) {
      const matched = row.participants.some((participant) => {
        if (some.role?.in && !some.role.in.includes(participant.role)) return false
        if (some.address?.equals && participant.address.toLowerCase() !== some.address.equals.toLowerCase()) return false
        return true
      })
      if (!matched) return false
    }
  }
  return true
}

function makeFakeQueueDb() {
  const baseDate = new Date("2026-12-14T08:00:00Z")
  const rows: FakeMessageRow[] = [
    {
      id: "m-arenda-in",
      messageId: "<m1@partner.ru>",
      inReplyTo: null,
      references: [],
      subject: "Согласование допсоглашения",
      fromAddress: "client@vostok.ru",
      fromName: "Каминскас Юлия",
      sentAt: baseDate,
      receivedAt: baseDate,
      direction: "INBOUND",
      triageStatus: "UNMATCHED",
      state: "COMPLETE",
      text: "Добрый день! ДС согласовано с нашей стороны.",
      _count: { attachments: 2 },
      links: [],
      participants: [
        { role: "FROM", address: "client@vostok.ru", name: "Каминскас Юлия" },
        { role: "TO", address: "arenda@uketro.ru", name: null },
        { role: "CC", address: "connector-archive@uketro.ru", name: null },
      ],
    },
    {
      id: "m-zayavka-in",
      messageId: "<m2@tenant.ru>",
      inReplyTo: null,
      references: [],
      subject: "Протечка в корпусе 3",
      fromAddress: "office@tenant.ru",
      fromName: "Арендатор офиса 302",
      sentAt: baseDate,
      receivedAt: baseDate,
      direction: "INBOUND",
      triageStatus: "AMBIGUOUS",
      state: "COMPLETE",
      text: "Просим направить сантехника в офис 302.",
      _count: { attachments: 1 },
      links: [],
      participants: [
        { role: "FROM", address: "office@tenant.ru", name: "Арендатор офиса 302" },
        { role: "TO", address: "uk_zayavka@uketro.ru", name: null },
      ],
    },
    {
      id: "m-staff-in",
      messageId: "<m3@partner.ru>",
      inReplyTo: null,
      references: [],
      subject: "Извещение по оборудованию",
      fromAddress: "sklyarov@partner.ru",
      fromName: "Скляров Михаил Александрович",
      sentAt: baseDate,
      receivedAt: baseDate,
      direction: "INBOUND",
      triageStatus: "UNMATCHED",
      state: "COMPLETE",
      text: "Просьба уточнить местонахождение документа.",
      _count: { attachments: 0 },
      links: [],
      participants: [
        { role: "FROM", address: "sklyarov@partner.ru", name: "Скляров Михаил Александрович" },
        { role: "TO", address: "connector-archive@uketro.ru", name: null },
        { role: "TO", address: "ivanov@uketro.ru", name: "Иванов Алексей Сергеевич" },
        { role: "CC", address: "petrov@uketro.ru", name: "Петров Иван Петрович" },
      ],
    },
    {
      id: "m-arenda-out",
      messageId: "<m4@uketro.ru>",
      inReplyTo: null,
      references: [],
      subject: "Ответ по коммерческому предложению",
      fromAddress: "arenda@uketro.ru",
      fromName: null,
      sentAt: baseDate,
      receivedAt: baseDate,
      direction: "OUTBOUND",
      triageStatus: "UNMATCHED",
      state: "COMPLETE",
      text: "Направляем проект договора аренды.",
      _count: { attachments: 1 },
      links: [],
      participants: [
        { role: "FROM", address: "arenda@uketro.ru", name: null },
        { role: "TO", address: "prospect@new-client.ru", name: null },
      ],
    },
  ]

  let lastWhere: Record<string, unknown> | null = null

  const db = {
    get lastWhere() {
      return lastWhere
    },
    mailMessage: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        lastWhere = where
        return rows
          .filter((row) => matchesWhere(row, where))
          .map((row) => ({
            ...row,
            participants: row.participants.filter((participant) => participant.role === "TO" || participant.role === "CC"),
          }))
      },
      count: async ({ where }: { where: Record<string, unknown> }) => rows.filter((row) => matchesWhere(row, where)).length,
    },
  }

  return db
}

test("listMail возвращает serviceMailbox / recipientPreview и фильтрует очередь по параметру mailbox", async () => {
  const db = makeFakeQueueDb()
  const officer = { id: "u-officer", role: "CONTRACT_OFFICER" }

  const allQueue = await listMail(db as unknown as PrismaClient, officer, { triage: "queue" }, { skip: 0, take: 20 })
  assert.equal(allQueue.total, 4)

  const byId = new Map(allQueue.items.map((item) => [item.id, item]))
  assert.deepEqual(byId.get("m-arenda-in")?.serviceMailbox, { address: "arenda@uketro.ru", label: "Аренда" })
  assert.equal(byId.get("m-arenda-in")?.recipientPreview, null)
  assert.deepEqual(byId.get("m-zayavka-in")?.serviceMailbox, { address: "uk_zayavka@uketro.ru", label: "Заявки" })
  assert.equal(byId.get("m-staff-in")?.serviceMailbox, null)
  assert.deepEqual(byId.get("m-staff-in")?.recipientPreview, {
    address: "ivanov@uketro.ru",
    label: "Иванов",
    extraCount: 1,
    addresses: ["ivanov@uketro.ru", "petrov@uketro.ru"],
  })
  assert.deepEqual(byId.get("m-arenda-out")?.serviceMailbox, { address: "arenda@uketro.ru", label: "Аренда" })
  assert.equal("participants" in (byId.get("m-arenda-in") ?? {}), false, "сырой список участников не утекает в listMail")

  // Фильтр по arenda@uketro.ru: находит входящее и исходящее.
  const onlyArenda = await listMail(
    db as unknown as PrismaClient,
    officer,
    { triage: "queue", mailbox: "arenda@uketro.ru" },
    { skip: 0, take: 20 },
  )
  assert.deepEqual(
    onlyArenda.items.map((item) => item.id),
    ["m-arenda-in", "m-arenda-out"],
  )

  // Фильтр по uk_zayavka@uketro.ru совместно с triage=AMBIGUOUS.
  const onlyZayavka = await listMail(
    db as unknown as PrismaClient,
    officer,
    { triage: "AMBIGUOUS", mailbox: "UK_ZAYAVKA@UKETRO.RU" },
    { skip: 0, take: 20 },
  )
  assert.deepEqual(
    onlyZayavka.items.map((item) => item.id),
    ["m-zayavka-in"],
  )

  // Фильтр по техническому ящику connector-archive@uketro.ru всегда пустой.
  const archived = await listMail(
    db as unknown as PrismaClient,
    officer,
    { triage: "queue", mailbox: "connector-archive@uketro.ru" },
    { skip: 0, take: 20 },
  )
  assert.equal(archived.total, 0)
  assert.deepEqual(archived.items, [])
})

test("HTTP-маршрут GET /api/mail/messages принимает query-параметр mailbox и валидирует его", async () => {
  const db = makeFakeQueueDb()
  const admin: Actor = {
    id: "u-admin",
    role: "ADMIN",
    email: "admin@uketro.ru",
    firstName: "Админ",
    lastName: "УК",
    departmentId: null,
    sessionId: "sess-1",
  }
  const routes = createMailRoutes({
    env: { UKETRO_FEATURE_MAIL: "true" },
    client: db as unknown as PrismaClient,
    loadActor: async () => admin,
  })

  const okRes = await routes.list(
    new Request("https://uketro.test/api/mail/messages?triage=queue&mailbox=UK_ZAYAVKA@uketro.ru"),
    { params: Promise.resolve({}) },
  )
  assert.equal(okRes.status, 200)
  const okBody = (await okRes.json()) as { items: Array<{ id: string; serviceMailbox: { address: string; label: string } | null }>; total: number }
  assert.equal(okBody.total, 1)
  assert.equal(okBody.items[0]?.id, "m-zayavka-in")
  assert.deepEqual(okBody.items[0]?.serviceMailbox, { address: "uk_zayavka@uketro.ru", label: "Заявки" })

  const badRes = await routes.list(
    new Request("https://uketro.test/api/mail/messages?triage=queue&mailbox=not-an-email"),
    { params: Promise.resolve({}) },
  )
  assert.equal(badRes.status, 400)
})
