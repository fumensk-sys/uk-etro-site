import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import type { PrismaClient } from "@prisma/client"
import { resolveMailboxBadge } from "../components/mail/mail-shared"
import type { Actor } from "../lib/api/with-auth"
import {
  MAIL_DOMAIN_AUTOLINK_SETTING_KEY,
  evaluateDomainAutolink,
  isPublicEmailDomain,
  mailDomainAutolinkSettingSchema,
  normalizeAutolinkDomain,
  parseMailDomainAutolinkSetting,
  validateAutolinkDomain,
} from "../lib/mail/domain-autolink"
import {
  addDomainAutolinkRule,
  listDomainAutolinkRuleViews,
  readActiveUkStaffEmails,
  readDomainAutolinkRules,
  removeDomainAutolinkRule,
  updateDomainAutolinkRule,
} from "../lib/mail/domain-autolink-settings"
import { createFsBlobStore } from "../lib/mail/ingest/blob-store"
import { createIngestHandlers } from "../lib/mail/ingest/handlers"
import type { MessageRequest } from "../lib/mail/ingest/schema"
import { runDomainAutolinkBackfill } from "../lib/mail/read/domain-autolink-backfill"
import { decideMatch, matchMessage } from "../lib/mail/read/matching"
import { createMailRoutes } from "../lib/mail/read/routes"
import {
  DEFAULT_MAILBOX_TAGS,
  classifyMailDirection,
  resolveMailMailboxPreview,
} from "../lib/mail/service-mailboxes"
import { parseCliArgs, runBackfillMailDomainLinks } from "../scripts/backfill-mail-domain-links.mjs"
import { createMemoryIngestRepository } from "./support/ingest-memory-repository"

const sha = (value: string) => createHash("sha256").update(value).digest("hex")

type FakeMessageRow = {
  id: string
  state: "RECEIVING" | "COMPLETE"
  direction: "INBOUND" | "OUTBOUND" | "INTERNAL" | "UNKNOWN"
  triageStatus: "PENDING" | "MATCHED" | "AMBIGUOUS" | "UNMATCHED" | "DISMISSED"
  inReplyTo: string | null
  references: string[]
  subject: string
  fromAddress: string
  sentAt: Date | null
  receivedAt: Date
  participants: Array<{ role: "FROM" | "TO" | "CC" | "REPLY_TO"; address: string; name: string | null }>
}

type FakeLinkRow = {
  id: string
  messageId: string
  counterpartyId: string | null
  staffUserId: string | null
  departmentId: string | null
  method: "AUTO" | "MANUAL"
}

type FakeCounterpartyRow = {
  id: string
  name: string
  inn: string | null
  isArchived: boolean
  emails?: string[]
}

type FakeUserRow = {
  id: string
  email: string
  role: string
  isActive: boolean
}

function createFakeMailDb(seed?: {
  counterparties?: FakeCounterpartyRow[]
  users?: FakeUserRow[]
  messages?: FakeMessageRow[]
  links?: FakeLinkRow[]
  settings?: Record<string, unknown>
}) {
  const settings = new Map<string, unknown>(Object.entries(seed?.settings ?? {}))
  const counterparties = new Map<string, FakeCounterpartyRow>(
    (seed?.counterparties ?? []).map((cp) => [cp.id, { ...cp }]),
  )
  const users: FakeUserRow[] = (seed?.users ?? []).map((u) => ({ ...u }))
  const messages = new Map<string, FakeMessageRow>(
    (seed?.messages ?? []).map((m) => [m.id, { ...m, participants: [...m.participants] }]),
  )
  const links: FakeLinkRow[] = (seed?.links ?? []).map((l) => ({ ...l }))
  const publications: Array<Record<string, unknown>> = []
  const audits: Array<{ action: string; entity: string; entityId: string; after?: unknown; reason?: string | null }> = []

  let linkSeq = 100

  function linksOf(messageId: string) {
    return links.filter((l) => l.messageId === messageId)
  }

  function matchesWhere(msg: FakeMessageRow, where: Record<string, unknown>): boolean {
    if (where.id) {
      if (typeof where.id === "string" && msg.id !== where.id) return false
      if (typeof where.id === "object" && where.id !== null && "in" in where.id) {
        const list = (where.id as { in: string[] }).in
        if (!list.includes(msg.id)) return false
      }
    }
    if (where.state && msg.state !== where.state) return false
    if (where.direction && msg.direction !== where.direction) return false
    if (where.triageStatus) {
      if (typeof where.triageStatus === "string" && msg.triageStatus !== where.triageStatus) return false
      if (typeof where.triageStatus === "object" && where.triageStatus !== null && "in" in where.triageStatus) {
        const list = (where.triageStatus as { in: string[] }).in
        if (!list.includes(msg.triageStatus)) return false
      }
    }
    if (where.fromAddress && typeof where.fromAddress === "object" && "endsWith" in where.fromAddress) {
      const suffix = String((where.fromAddress as { endsWith: string }).endsWith).toLowerCase()
      if (!msg.fromAddress.toLowerCase().endsWith(suffix)) return false
    }
    if (Array.isArray(where.OR)) {
      if (!where.OR.some((clause) => matchesWhere(msg, clause as Record<string, unknown>))) return false
    }
    if (where.links && typeof where.links === "object" && "none" in where.links) {
      const msgLinks = linksOf(msg.id)
      const hasAny = msgLinks.some((l) => Boolean(l.counterpartyId || l.staffUserId || l.departmentId))
      if (hasAny) return false
    }
    return true
  }

  const db = {
    siteSetting: {
      findUnique: async ({ where }: { where: { key: string } }) =>
        settings.has(where.key) ? { value: settings.get(where.key) } : null,
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { key: string }
        create: { value: unknown }
        update: { value: unknown }
      }) => {
        settings.set(where.key, settings.has(where.key) ? update.value : create.value)
      },
    },
    counterparty: {
      findUnique: async ({ where }: { where: { id: string } }) => counterparties.get(where.id) ?? null,
      findFirst: async ({ where }: { where: { id: string; isArchived?: boolean } }) => {
        const cp = counterparties.get(where.id)
        if (!cp) return null
        if (typeof where.isArchived === "boolean" && cp.isArchived !== where.isArchived) return null
        return cp
      },
      findMany: async ({ where }: { where?: { id?: { in: string[] }; isArchived?: boolean } } = {}) => {
        return [...counterparties.values()].filter((cp) => {
          if (where?.id?.in && !where.id.in.includes(cp.id)) return false
          if (typeof where?.isArchived === "boolean" && cp.isArchived !== where.isArchived) return false
          return true
        })
      },
    },
    user: {
      findMany: async ({ where }: { where?: { isActive?: boolean; role?: { in: string[] } } } = {}) => {
        return users.filter((u) => {
          if (typeof where?.isActive === "boolean" && u.isActive !== where.isActive) return false
          if (where?.role?.in && !where.role.in.includes(u.role)) return false
          return true
        })
      },
    },
    mailMessage: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const msg = messages.get(where.id)
        if (!msg) return null
        return { ...msg, links: linksOf(msg.id) }
      },
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        return [...messages.values()]
          .filter((msg) => matchesWhere(msg, where))
          .map((msg) => ({ ...msg, links: linksOf(msg.id) }))
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>
        data: Partial<Pick<FakeMessageRow, "triageStatus">>
      }) => {
        let count = 0
        for (const msg of messages.values()) {
          if (!matchesWhere(msg, where)) continue
          if (data.triageStatus) msg.triageStatus = data.triageStatus
          count += 1
        }
        return { count }
      },
    },
    mailLink: {
      findFirst: async ({ where }: { where: { messageId: string; counterpartyId?: { not: null } } }) => {
        return (
          links.find(
            (l) =>
              l.messageId === where.messageId &&
              (where.counterpartyId?.not === null ? l.counterpartyId !== null : true),
          ) ?? null
        )
      },
      findMany: async () => [],
      upsert: async ({
        where,
        create,
      }: {
        where: { messageId_counterpartyId: { messageId: string; counterpartyId: string } }
        create: { messageId: string; counterpartyId: string; method: "AUTO" | "MANUAL" }
      }) => {
        const exists = links.find(
          (l) =>
            l.messageId === where.messageId_counterpartyId.messageId &&
            l.counterpartyId === where.messageId_counterpartyId.counterpartyId,
        )
        if (exists) return exists
        const row: FakeLinkRow = {
          id: `lnk-${++linkSeq}`,
          messageId: create.messageId,
          counterpartyId: create.counterpartyId,
          staffUserId: null,
          departmentId: null,
          method: create.method,
        }
        links.push(row)
        return row
      },
      createMany: async ({
        data,
        skipDuplicates,
      }: {
        data: Array<{ messageId: string; counterpartyId: string; method: "AUTO" | "MANUAL" }>
        skipDuplicates?: boolean
      }) => {
        let count = 0
        for (const item of data) {
          const exists = links.some(
            (l) => l.messageId === item.messageId && l.counterpartyId === item.counterpartyId,
          )
          if (exists) {
            if (skipDuplicates) continue
            throw new Error("DUPLICATE_MAIL_LINK")
          }
          links.push({
            id: `lnk-${++linkSeq}`,
            messageId: item.messageId,
            counterpartyId: item.counterpartyId,
            staffUserId: null,
            departmentId: null,
            method: item.method,
          })
          count += 1
        }
        return { count }
      },
    },
    mailTenantPublication: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        publications.push(data)
        return data
      },
    },
    auditLog: {
      create: async ({
        data,
      }: {
        data: { action: string; entity: string; entityId: string; after?: unknown; reason?: string | null }
      }) => {
        audits.push(data)
      },
    },
    $queryRaw: async (_strings: TemplateStringsArray, ...values: unknown[]) => {
      const addresses = ((values[0] as string[]) ?? []).map((a) => a.toLowerCase())
      const matched: Array<{ id: string }> = []
      for (const cp of counterparties.values()) {
        if (cp.isArchived) continue
        if ((cp.emails ?? []).some((e) => addresses.includes(e.trim().toLowerCase()))) {
          matched.push({ id: cp.id })
        }
      }
      return matched
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(db),
  }

  return {
    db: db as unknown as PrismaClient,
    settings,
    counterparties,
    users,
    messages,
    links,
    publications,
    audits,
  }
}

function makeIngestPayload(overrides: {
  key: string
  from: string
  to: string[]
  cc?: string[]
  subject?: string
  direction?: "INBOUND" | "OUTBOUND" | "INTERNAL" | "UNKNOWN"
}): MessageRequest {
  return {
    schemaVersion: 1,
    connectorId: "exchange-lan",
    source: { key: "exchange-main", kind: "EXCHANGE_MAILBOX" },
    item: {
      key: overrides.key,
      folder: "inbox",
      receivedAt: "2026-12-20T09:00:00+07:00",
      rawSha256: sha(overrides.key),
      rawSize: 1024,
    },
    message: {
      messageId: `<${overrides.key}@eag.su>`,
      inReplyTo: null,
      references: [],
      date: "2026-12-20T09:00:00+07:00",
      subject: overrides.subject ?? "Рабочий вопрос",
      from: { address: overrides.from, name: null },
      replyTo: [],
      to: overrides.to.map((address) => ({ address, name: null })),
      cc: (overrides.cc ?? []).map((address) => ({ address, name: null })),
      direction: overrides.direction ?? "UNKNOWN",
      text: "Добрый день, направляем письмо.",
      html: null,
      attachments: [],
    },
  }
}

test("sklyarov@eag.su → arenda@uketro.ru и uk_zayavka@uketro.ru: INBOUND, автопривязка к ЭЛЕКТРОАГРЕГАТ АО, 0 публикаций арендатору", async () => {
  const store = createFakeMailDb({
    counterparties: [
      { id: "cp-eag", name: "ЭЛЕКТРОАГРЕГАТ АО", inn: "5401100000", isArchived: false },
    ],
    users: [
      // Активный сотрудник УК с адресом @uketro.ru — не влияет на sklyarov@eag.su
      { id: "u-admin", email: "admin@uketro.ru", role: "ADMIN", isActive: true },
      // Арендатор с адресом sklyarov@eag.su — НЕ сотрудник УК, должен оставаться внешним!
      { id: "u-tenant", email: "sklyarov@eag.su", role: "TENANT", isActive: true },
    ],
    settings: {
      [MAIL_DOMAIN_AUTOLINK_SETTING_KEY]: {
        rules: [{ domain: "eag.su", counterpartyId: "cp-eag", excludeUkStaff: true }],
      },
    },
  })

  const root = mkdtempSync(path.join(tmpdir(), "ingest-domain-autolink-"))
  const memory = createMemoryIngestRepository()

  const handlers = createIngestHandlers({
    repo: memory.repo,
    blobs: createFsBlobStore(() => root),
    loadMailboxTags: async () => DEFAULT_MAILBOX_TAGS,
    loadUkStaffEmails: () => readActiveUkStaffEmails(store.db),
    onMessageComplete: async (messageId) => {
      const memMsg = memory.messages.get(messageId)!
      store.messages.set(messageId, {
        id: messageId,
        state: memMsg.state,
        direction: memMsg.direction,
        triageStatus: "PENDING",
        inReplyTo: memMsg.inReplyTo,
        references: memMsg.references,
        subject: memMsg.subject,
        fromAddress: memMsg.fromAddress,
        sentAt: memMsg.sentAt,
        receivedAt: new Date("2026-12-20T09:00:00+07:00"),
        participants: memMsg.participants.map(({ role, address, name }) => ({ role, address, name })),
      })
      await matchMessage(store.db, messageId, ["uketro.ru"], DEFAULT_MAILBOX_TAGS)
    },
  })

  for (const recipient of ["arenda@uketro.ru", "uk_zayavka@uketro.ru", "uk_zayavka@eag.su"]) {
    const payload = makeIngestPayload({
      key: `sklyarov-to-${recipient}`,
      from: "Sklyarov@EAG.SU",
      to: [recipient],
      subject: `Письмо на ${recipient}`,
    })
    const response = await handlers.postMessage({
      request: new Request("https://uketro.test/api/ingest/v1/messages", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
      params: {},
    })
    assert.equal(response.status, 201)
    const body = (await response.json()) as { id: string }

    const stored = store.messages.get(body.id)
    assert.ok(stored)
    assert.equal(stored.direction, "INBOUND", `направление для ${recipient}`)
    assert.equal(stored.triageStatus, "MATCHED", `статус разбора для ${recipient}`)

    const msgLinks = store.links.filter((l) => l.messageId === body.id)
    assert.equal(msgLinks.length, 1)
    assert.equal(msgLinks[0]?.counterpartyId, "cp-eag")
    assert.equal(msgLinks[0]?.method, "AUTO")
  }

  // Записан аудит автопривязки по домену и создано 0 публикаций арендатору
  assert.equal(store.audits.filter((a) => a.action === "mail.autolink.domain").length, 3)
  assert.match(store.audits[0]?.reason ?? "", /@eag\.su/)
  assert.equal(store.publications.length, 0, "автопривязка НИКОГДА не публикует письмо арендатору")
})

test("konikon@rarus.ru → uk_zayavka@eag.su: INBOUND, тег «Заявки», НЕ привязывается к ЭЛЕКТРОАГРЕГАТ АО", async () => {
  const store = createFakeMailDb({
    counterparties: [{ id: "cp-eag", name: "ЭЛЕКТРОАГРЕГАТ АО", inn: "5401100000", isArchived: false }],
    settings: {
      [MAIL_DOMAIN_AUTOLINK_SETTING_KEY]: {
        rules: [{ domain: "eag.su", counterpartyId: "cp-eag", excludeUkStaff: true }],
      },
    },
    messages: [
      {
        id: "m-rarus",
        state: "COMPLETE",
        direction: "INBOUND",
        triageStatus: "PENDING",
        inReplyTo: null,
        references: [],
        subject: "Заявка на пропуск",
        fromAddress: "konikon@rarus.ru",
        sentAt: new Date("2026-12-20T10:00:00+07:00"),
        receivedAt: new Date("2026-12-20T10:00:00+07:00"),
        participants: [
          { role: "FROM", address: "konikon@rarus.ru", name: null },
          { role: "TO", address: "uk_zayavka@eag.su", name: null },
        ],
      },
    ],
  })

  const direction = classifyMailDirection({
    fromAddress: "konikon@rarus.ru",
    recipients: ["uk_zayavka@eag.su"],
    ownDomains: ["uketro.ru"],
    declaredDirection: "UNKNOWN",
    mailboxTags: DEFAULT_MAILBOX_TAGS,
  })
  assert.equal(direction, "INBOUND")

  const preview = resolveMailMailboxPreview({
    direction,
    fromAddress: "konikon@rarus.ru",
    participants: [{ role: "TO", address: "uk_zayavka@eag.su", name: null }],
    ownDomains: ["uketro.ru"],
    mailboxTags: DEFAULT_MAILBOX_TAGS,
  })
  const badge = resolveMailboxBadge({ direction, ...preview }, DEFAULT_MAILBOX_TAGS)
  assert.equal(badge?.label, "Заявки")
  assert.equal(badge?.prefix, "Кому")

  const status = await matchMessage(store.db, "m-rarus", ["uketro.ru"], DEFAULT_MAILBOX_TAGS)
  assert.equal(status, "UNMATCHED")
  assert.equal(store.links.length, 0, "правило по eag.su проверяет только fromAddress, не To")
  assert.equal(store.publications.length, 0)
})

test("исключения: служебный ящик uk_zayavka@eag.su, технический connector-archive@uketro.ru и сотрудники УК с @eag.su не ломают INTERNAL", async () => {
  const ukStaffEmails = new Set(["ivanov@eag.su", "petrov@uketro.ru"])
  const rules = [{ domain: "eag.su", counterpartyId: "cp-eag", excludeUkStaff: true }]

  // 1. Служебный адрес УК и технический адрес коннектора НИКОГДА не автопривязываются
  assert.deepEqual(
    evaluateDomainAutolink({
      direction: "INBOUND",
      fromAddress: "uk_zayavka@eag.su",
      rules,
      ownDomains: ["uketro.ru"],
      mailboxTags: DEFAULT_MAILBOX_TAGS,
      ukStaffEmails,
    }),
    { matched: false, reason: "service_mailbox" },
  )
  assert.deepEqual(
    evaluateDomainAutolink({
      direction: "INBOUND",
      fromAddress: "connector-archive@uketro.ru",
      rules,
      ownDomains: ["uketro.ru"],
      mailboxTags: DEFAULT_MAILBOX_TAGS,
      ukStaffEmails,
    }),
    { matched: false, reason: "technical_mailbox" },
  )

  // 2. Сотрудник УК ivanov@eag.su пишет коллеге или на служебный ящик → строго INTERNAL
  assert.equal(
    classifyMailDirection({
      fromAddress: "ivanov@eag.su",
      recipients: ["petrov@uketro.ru", "uk_zayavka@eag.su"],
      ownDomains: ["uketro.ru"],
      declaredDirection: "UNKNOWN",
      mailboxTags: DEFAULT_MAILBOX_TAGS,
      ukStaffEmails,
    }),
    "INTERNAL",
  )
  // Сотрудник УК ivanov@eag.su пишет внешнему sklyarov@eag.su → OUTBOUND
  assert.equal(
    classifyMailDirection({
      fromAddress: "ivanov@eag.su",
      recipients: ["sklyarov@eag.su"],
      ownDomains: ["uketro.ru"],
      declaredDirection: "UNKNOWN",
      mailboxTags: DEFAULT_MAILBOX_TAGS,
      ukStaffEmails,
    }),
    "OUTBOUND",
  )
  // Внешний sklyarov@eag.su пишет сотруднику УК ivanov@eag.su → INBOUND
  assert.equal(
    classifyMailDirection({
      fromAddress: "sklyarov@eag.su",
      recipients: ["ivanov@eag.su"],
      ownDomains: ["uketro.ru"],
      declaredDirection: "UNKNOWN",
      mailboxTags: DEFAULT_MAILBOX_TAGS,
      ukStaffEmails,
    }),
    "INBOUND",
  )

  // 3. Флаг excludeUkStaff: при true исключает ivanov@eag.su даже на историческом INBOUND-письме, при false разрешает
  assert.deepEqual(
    evaluateDomainAutolink({
      direction: "INBOUND",
      fromAddress: "ivanov@eag.su",
      rules,
      ownDomains: ["uketro.ru"],
      mailboxTags: DEFAULT_MAILBOX_TAGS,
      ukStaffEmails,
    }),
    { matched: false, reason: "uk_staff" },
  )
  const allowedWhenFlagOff = evaluateDomainAutolink({
    direction: "INBOUND",
    fromAddress: "ivanov@eag.su",
    rules: [{ domain: "eag.su", counterpartyId: "cp-eag", excludeUkStaff: false }],
    ownDomains: ["uketro.ru"],
    mailboxTags: DEFAULT_MAILBOX_TAGS,
    ukStaffEmails,
  })
  assert.equal(allowedWhenFlagOff.matched, true)

  // 4. Неактивный сотрудник не считается активным персоналом УК
  const store = createFakeMailDb({
    users: [
      { id: "u-active", email: "ActiveStaff@eag.su", role: "EMPLOYEE", isActive: true },
      { id: "u-inactive", email: "former@eag.su", role: "EMPLOYEE", isActive: false },
      { id: "u-tenant", email: "sklyarov@eag.su", role: "TENANT", isActive: true },
    ],
  })
  const loadedStaff = await readActiveUkStaffEmails(store.db)
  assert.equal(loadedStaff.has("activestaff@eag.su"), true)
  assert.equal(loadedStaff.has("former@eag.su"), false)
  assert.equal(loadedStaff.has("sklyarov@eag.su"), false)
})

test("защита от публичных доменов, собственного домена УК, некорректного ввода и дубля домена на двух контрагентах", async () => {
  // Нормализация и публичные домены
  assert.equal(normalizeAutolinkDomain("  *@EAG.SU "), "eag.su")
  assert.equal(normalizeAutolinkDomain("@eag.su"), "eag.su")
  assert.equal(normalizeAutolinkDomain("sklyarov@eag.su"), null)

  for (const pub of [
    "gmail.com",
    "mail.ru",
    "yandex.ru",
    "bk.ru",
    "inbox.ru",
    "list.ru",
    "rambler.ru",
    "sub.mail.ru",
    "YANDEX.RU",
  ]) {
    assert.equal(isPublicEmailDomain(pub), true, `ожидался публичный домен: ${pub}`)
    const check = validateAutolinkDomain(pub, { ownDomains: ["uketro.ru"] })
    assert.equal(check.ok, false, `валидатор обязан отклонять ${pub}`)
    assert.equal(
      mailDomainAutolinkSettingSchema.safeParse({
        rules: [{ domain: pub, counterpartyId: "cp-1", excludeUkStaff: true }],
      }).success,
      false,
      `схема обязана отклонять ${pub}`,
    )
  }

  // Собственный домен УК отклоняется
  assert.equal(validateAutolinkDomain("uketro.ru", { ownDomains: ["uketro.ru"] }).ok, false)
  assert.equal(validateAutolinkDomain("mail.uketro.ru", { ownDomains: ["uketro.ru"] }).ok, false)

  // Полный email отклоняется
  assert.equal(validateAutolinkDomain("sklyarov@eag.su", { ownDomains: ["uketro.ru"] }).ok, false)

  // Дубль домена на двух разных контрагентах в схеме отклоняется
  assert.equal(
    mailDomainAutolinkSettingSchema.safeParse({
      rules: [
        { domain: "eag.su", counterpartyId: "cp-1", excludeUkStaff: true },
        { domain: "EAG.SU", counterpartyId: "cp-2", excludeUkStaff: true },
      ],
    }).success,
    false,
  )

  // Повреждённые значения в БД безопасно отфильтровываются при чтении
  const parsed = parseMailDomainAutolinkSetting([
    { domain: "gmail.com", counterpartyId: "cp-1" },
    { domain: "EAG.SU", counterpartyId: "cp-eag" },
  ])
  assert.deepEqual(parsed, {
    rules: [{ domain: "eag.su", counterpartyId: "cp-eag", excludeUkStaff: true }],
  })

  // Дубль домена при добавлении через сервис даёт 409
  const store = createFakeMailDb({
    counterparties: [
      { id: "cp-eag", name: "ЭЛЕКТРОАГРЕГАТ АО", inn: "5401100000", isArchived: false },
      { id: "cp-td", name: "ТД ЭЛЕКТРОАГРЕГАТ ООО", inn: "5401200000", isArchived: false },
    ],
  })
  const added = await addDomainAutolinkRule(store.db, { id: "u-admin" }, { domain: "EAG.SU", counterpartyId: "cp-eag" })
  assert.equal(added.domain, "eag.su")
  assert.equal(added.excludeUkStaff, true)

  await assert.rejects(
    () => addDomainAutolinkRule(store.db, { id: "u-admin" }, { domain: "eag.su", counterpartyId: "cp-td" }),
    (err: { status?: number; code?: string }) => err.status === 409 && err.code === "DOMAIN_ALREADY_BOUND",
  )

  const updated = await updateDomainAutolinkRule(store.db, { id: "u-admin" }, { domain: "eag.su", excludeUkStaff: false })
  assert.equal(updated.excludeUkStaff, false)
  assert.equal((await readDomainAutolinkRules(store.db))[0]?.excludeUkStaff, false)

  const listed = await listDomainAutolinkRuleViews(store.db, { counterpartyId: "cp-eag" })
  assert.equal(listed.rules.length, 1)

  const removed = await removeDomainAutolinkRule(store.db, { id: "u-admin" }, { domain: "eag.su" })
  assert.equal(removed.ok, true)
  assert.equal((await readDomainAutolinkRules(store.db)).length, 0)
})

test("приоритет и защита ручной привязки: точный контакт важнее домена, ручная связь не перезаписывается", async () => {
  // 1. decideMatch: точный контакт важнее домена, цепочка важнее контакта
  assert.deepEqual(
    decideMatch([
      { counterpartyId: "cp-td", via: "contact" },
      { counterpartyId: "cp-eag", via: "domain" },
    ]),
    { status: "MATCHED", counterpartyId: "cp-td", via: "contact" },
  )
  assert.deepEqual(
    decideMatch([{ counterpartyId: "cp-eag", via: "domain" }]),
    { status: "MATCHED", counterpartyId: "cp-eag", via: "domain" },
  )

  // 2. Если на письме уже есть ручная связь с другим контрагентом — не перезаписывать
  const store = createFakeMailDb({
    counterparties: [
      { id: "cp-eag", name: "ЭЛЕКТРОАГРЕГАТ АО", inn: "5401100000", isArchived: false },
      { id: "cp-td", name: "ТД ЭЛЕКТРОАГРЕГАТ ООО", inn: "5401200000", isArchived: false, emails: ["td-boss@eag.su"] },
    ],
    settings: {
      [MAIL_DOMAIN_AUTOLINK_SETTING_KEY]: {
        rules: [{ domain: "eag.su", counterpartyId: "cp-eag", excludeUkStaff: true }],
      },
    },
    messages: [
      {
        id: "m-manual",
        state: "COMPLETE",
        direction: "INBOUND",
        triageStatus: "PENDING",
        inReplyTo: null,
        references: [],
        subject: "Ручная привязка",
        fromAddress: "sklyarov@eag.su",
        sentAt: new Date("2026-12-20T10:00:00Z"),
        receivedAt: new Date("2026-12-20T10:00:00Z"),
        participants: [{ role: "TO", address: "arenda@uketro.ru", name: null }],
      },
      {
        id: "m-exact-contact",
        state: "COMPLETE",
        direction: "INBOUND",
        triageStatus: "PENDING",
        inReplyTo: null,
        references: [],
        subject: "От точного контакта ТД",
        fromAddress: "td-boss@eag.su",
        sentAt: new Date("2026-12-20T10:05:00Z"),
        receivedAt: new Date("2026-12-20T10:05:00Z"),
        participants: [{ role: "TO", address: "arenda@uketro.ru", name: null }],
      },
    ],
    links: [
      {
        id: "lnk-manual-1",
        messageId: "m-manual",
        counterpartyId: "cp-td",
        staffUserId: null,
        departmentId: null,
        method: "MANUAL",
      },
    ],
  })

  await matchMessage(store.db, "m-manual", ["uketro.ru"], DEFAULT_MAILBOX_TAGS)
  const manualLinks = store.links.filter((l) => l.messageId === "m-manual")
  assert.equal(manualLinks.length, 1, "ручная привязка не перезаписана и не продублирована")
  assert.equal(manualLinks[0]?.counterpartyId, "cp-td")
  assert.equal(manualLinks[0]?.method, "MANUAL")

  await matchMessage(store.db, "m-exact-contact", ["uketro.ru"], DEFAULT_MAILBOX_TAGS)
  const contactLinks = store.links.filter((l) => l.messageId === "m-exact-contact")
  assert.equal(contactLinks.length, 1)
  assert.equal(contactLinks[0]?.counterpartyId, "cp-td", "точный контакт приоритетнее правила по домену")
})

test("идемпотентность backfill (API и сервис) + RBAC маршрутов /api/mail/domain-autolink*", async () => {
  const baseDate = new Date("2026-12-19T08:00:00Z")
  const store = createFakeMailDb({
    counterparties: [
      { id: "cp-eag", name: "ЭЛЕКТРОАГРЕГАТ АО", inn: "5401100000", isArchived: false },
      { id: "cp-other", name: "Другой контрагент", inn: "5401999999", isArchived: false },
    ],
    users: [{ id: "u-staff-eag", email: "uk-staff@eag.su", role: "EMPLOYEE", isActive: true }],
    settings: {
      [MAIL_DOMAIN_AUTOLINK_SETTING_KEY]: {
        rules: [{ domain: "eag.su", counterpartyId: "cp-eag", excludeUkStaff: true }],
      },
    },
    messages: [
      {
        id: "m-ok-1",
        state: "COMPLETE",
        direction: "INBOUND",
        triageStatus: "UNMATCHED",
        inReplyTo: null,
        references: [],
        subject: "Письмо 1 от Склярова",
        fromAddress: "sklyarov@eag.su",
        sentAt: baseDate,
        receivedAt: baseDate,
        participants: [{ role: "TO", address: "arenda@uketro.ru", name: null }],
      },
      {
        id: "m-ok-2",
        state: "COMPLETE",
        direction: "INBOUND",
        triageStatus: "PENDING",
        inReplyTo: null,
        references: [],
        subject: "Письмо 2 от бухгалтерии ЭАГ",
        fromAddress: "buh@eag.su",
        sentAt: baseDate,
        receivedAt: baseDate,
        participants: [{ role: "TO", address: "uk_zayavka@eag.su", name: null }],
      },
      {
        id: "m-manual-linked",
        state: "COMPLETE",
        direction: "INBOUND",
        triageStatus: "MATCHED",
        inReplyTo: null,
        references: [],
        subject: "Уже привязано вручную к другому",
        fromAddress: "special@eag.su",
        sentAt: baseDate,
        receivedAt: baseDate,
        participants: [{ role: "TO", address: "arenda@uketro.ru", name: null }],
      },
      {
        id: "m-uk-staff",
        state: "COMPLETE",
        direction: "INBOUND",
        triageStatus: "UNMATCHED",
        inReplyTo: null,
        references: [],
        subject: "Историческое письмо сотрудника УК",
        fromAddress: "uk-staff@eag.su",
        sentAt: baseDate,
        receivedAt: baseDate,
        participants: [{ role: "TO", address: "arenda@uketro.ru", name: null }],
      },
      {
        id: "m-service-alias",
        state: "COMPLETE",
        direction: "INBOUND",
        triageStatus: "UNMATCHED",
        inReplyTo: null,
        references: [],
        subject: "Служебный алиас",
        fromAddress: "uk_zayavka@eag.su",
        sentAt: baseDate,
        receivedAt: baseDate,
        participants: [{ role: "TO", address: "arenda@uketro.ru", name: null }],
      },
      {
        id: "m-rarus-to-zayavka",
        state: "COMPLETE",
        direction: "INBOUND",
        triageStatus: "UNMATCHED",
        inReplyTo: null,
        references: [],
        subject: "Внешний на uk_zayavka@eag.su",
        fromAddress: "konikon@rarus.ru",
        sentAt: baseDate,
        receivedAt: baseDate,
        participants: [{ role: "TO", address: "uk_zayavka@eag.su", name: null }],
      },
      {
        id: "m-dismissed",
        state: "COMPLETE",
        direction: "INBOUND",
        triageStatus: "DISMISSED",
        inReplyTo: null,
        references: [],
        subject: "Отклонённая рассылка",
        fromAddress: "news@eag.su",
        sentAt: baseDate,
        receivedAt: baseDate,
        participants: [{ role: "TO", address: "arenda@uketro.ru", name: null }],
      },
      {
        id: "m-internal",
        state: "COMPLETE",
        direction: "INTERNAL",
        triageStatus: "UNMATCHED",
        inReplyTo: null,
        references: [],
        subject: "Внутреннее",
        fromAddress: "someone@eag.su",
        sentAt: baseDate,
        receivedAt: baseDate,
        participants: [{ role: "TO", address: "arenda@uketro.ru", name: null }],
      },
    ],
    links: [
      {
        id: "lnk-existing-manual",
        messageId: "m-manual-linked",
        counterpartyId: "cp-other",
        staffUserId: null,
        departmentId: null,
        method: "MANUAL",
      },
    ],
  })

  // 1. Dry-run ничего не записывает и точно считает
  const preview = await runDomainAutolinkBackfill(store.db, { domain: "eag.su", dryRun: true })
  assert.equal(preview.dryRun, true)
  assert.equal(preview.eligibleCount, 2)
  assert.equal(preview.linkedCount, 0)
  assert.equal(preview.skippedAlreadyLinked, 1)
  assert.equal(preview.skippedUkStaff, 1)
  assert.equal(preview.skippedServiceMailbox, 1)
  assert.equal(preview.skippedDismissed, 1)
  assert.equal(store.links.length, 1, "dry-run не создаёт связей")

  // 2. Применение через HTTP-маршрут CONTRACT_OFFICER и проверка RBAC
  const actors: Record<string, Actor> = {
    admin: { id: "u-admin", role: "ADMIN", email: "a@uketro.ru", firstName: "А", lastName: "А", departmentId: null, sessionId: "s1" },
    officer: { id: "u-off", role: "CONTRACT_OFFICER", email: "o@uketro.ru", firstName: "О", lastName: "О", departmentId: null, sessionId: "s2" },
    head: { id: "u-head", role: "DEPT_HEAD", email: "h@uketro.ru", firstName: "Р", lastName: "Р", departmentId: null, sessionId: "s3" },
    emp: { id: "u-emp", role: "EMPLOYEE", email: "e@uketro.ru", firstName: "М", lastName: "М", departmentId: null, sessionId: "s4" },
    tenant: { id: "u-ten", role: "TENANT", email: "t@tenant.ru", firstName: "Т", lastName: "Т", departmentId: null, sessionId: "s5" },
  }
  const routes = createMailRoutes({
    env: { UKETRO_FEATURE_MAIL: "true" },
    client: store.db,
    loadActor: async (request) => actors[request.headers.get("x-test-actor") ?? ""] ?? null,
  })

  // Закрыто для анонима (401) и для EMPLOYEE / DEPT_HEAD / TENANT (404)
  assert.equal(
    (await routes.listDomainAutolink(new Request("https://uketro.test/api/mail/domain-autolink"), { params: Promise.resolve({}) })).status,
    401,
  )
  for (const deniedRole of ["head", "emp", "tenant"]) {
    assert.equal(
      (
        await routes.listDomainAutolink(
          new Request("https://uketro.test/api/mail/domain-autolink", { headers: { "x-test-actor": deniedRole } }),
          { params: Promise.resolve({}) },
        )
      ).status,
      404,
      `${deniedRole} не должен видеть /api/mail/domain-autolink`,
    )
    assert.equal(
      (
        await routes.runDomainAutolinkBackfill(
          new Request("https://uketro.test/api/mail/domain-autolink/backfill", {
            method: "POST",
            headers: { "x-test-actor": deniedRole, "content-type": "application/json" },
            body: JSON.stringify({ dryRun: true }),
          }),
          { params: Promise.resolve({}) },
        )
      ).status,
      404,
      `${deniedRole} не должен запускать backfill`,
    )
  }

  // CONTRACT_OFFICER запускает первый apply
  const firstApplyRes = await routes.runDomainAutolinkBackfill(
    new Request("https://uketro.test/api/mail/domain-autolink/backfill", {
      method: "POST",
      headers: { "x-test-actor": "officer", "content-type": "application/json" },
      body: JSON.stringify({ domain: "eag.su", counterpartyId: "cp-eag", dryRun: false }),
    }),
    { params: Promise.resolve({}) },
  )
  assert.equal(firstApplyRes.status, 200)
  const firstBody = (await firstApplyRes.json()) as { eligibleCount: number; linkedCount: number }
  assert.equal(firstBody.eligibleCount, 2)
  assert.equal(firstBody.linkedCount, 2)

  assert.equal(store.messages.get("m-ok-1")?.triageStatus, "MATCHED")
  assert.equal(store.messages.get("m-ok-2")?.triageStatus, "MATCHED")
  assert.equal(store.messages.get("m-rarus-to-zayavka")?.triageStatus, "UNMATCHED")
  assert.equal(store.messages.get("m-uk-staff")?.triageStatus, "UNMATCHED")
  assert.equal(store.messages.get("m-service-alias")?.triageStatus, "UNMATCHED")
  assert.equal(store.messages.get("m-dismissed")?.triageStatus, "DISMISSED")
  assert.equal(store.publications.length, 0, "backfill НИКОГДА не публикует письма арендатору")

  // Ручная связь m-manual-linked не затронута
  const manualAfter = store.links.filter((l) => l.messageId === "m-manual-linked")
  assert.equal(manualAfter.length, 1)
  assert.equal(manualAfter[0]?.counterpartyId, "cp-other")

  // 3. Повторный запуск backfill полностью идемпотентен: 0 дублей, linkedCount = 0
  const secondApplyRes = await routes.runDomainAutolinkBackfill(
    new Request("https://uketro.test/api/mail/domain-autolink/backfill", {
      method: "POST",
      headers: { "x-test-actor": "admin", "content-type": "application/json" },
      body: JSON.stringify({ domain: "eag.su", counterpartyId: "cp-eag", dryRun: false }),
    }),
    { params: Promise.resolve({}) },
  )
  assert.equal(secondApplyRes.status, 200)
  const secondBody = (await secondApplyRes.json()) as { eligibleCount: number; linkedCount: number }
  assert.equal(secondBody.eligibleCount, 0)
  assert.equal(secondBody.linkedCount, 0)
  assert.equal(store.links.length, 3, "итого ровно 1 старая ручная + 2 новых автосвязи, 0 дублей")
})

test("CLI-скрипт scripts/backfill-mail-domain-links.mjs: аргументы, защита публичных доменов, dry-run и идемпотентность apply", async () => {
  // Парсинг CLI аргументов: по умолчанию dry-run и excludeUkStaff = true
  const defaults = parseCliArgs(["--domain", "eag.su", "--counterparty-id", "cp-eag"])
  assert.deepEqual(defaults, {
    domain: "eag.su",
    counterpartyId: "cp-eag",
    excludeUkStaff: true,
    apply: false,
    confirm: null,
    help: false,
  })
  const applied = parseCliArgs(["--domain", "eag.su", "--counterparty-id", "cp-eag", "--apply", "--confirm", "uk_etro_dev"])
  assert.equal(applied.apply, true)
  assert.equal(applied.confirm, "uk_etro_dev")

  const baseDate = new Date("2026-12-19T12:00:00Z")
  const store = createFakeMailDb({
    counterparties: [{ id: "cp-eag", name: "ЭЛЕКТРОАГРЕГАТ АО", inn: "5401100000", isArchived: false }],
    users: [{ id: "u-staff", email: "staff@eag.su", role: "ADMIN", isActive: true }],
    messages: [
      {
        id: "cli-m-1",
        state: "COMPLETE",
        direction: "INBOUND",
        triageStatus: "UNMATCHED",
        inReplyTo: null,
        references: [],
        subject: "Запрос от ЭАГ",
        fromAddress: "sklyarov@eag.su",
        sentAt: baseDate,
        receivedAt: baseDate,
        participants: [{ role: "TO", address: "arenda@uketro.ru", name: null }],
      },
      {
        id: "cli-m-staff",
        state: "COMPLETE",
        direction: "INBOUND",
        triageStatus: "UNMATCHED",
        inReplyTo: null,
        references: [],
        subject: "Сотрудник УК",
        fromAddress: "staff@eag.su",
        sentAt: baseDate,
        receivedAt: baseDate,
        participants: [{ role: "TO", address: "arenda@uketro.ru", name: null }],
      },
      {
        id: "cli-m-alias",
        state: "COMPLETE",
        direction: "INBOUND",
        triageStatus: "UNMATCHED",
        inReplyTo: null,
        references: [],
        subject: "Алиас УК",
        fromAddress: "uk_zayavka@eag.su",
        sentAt: baseDate,
        receivedAt: baseDate,
        participants: [{ role: "TO", address: "arenda@uketro.ru", name: null }],
      },
    ],
  })

  // Публичные домены отклоняются
  await assert.rejects(
    () => runBackfillMailDomainLinks(store.db, { domain: "gmail.com", counterpartyId: "cp-eag", apply: false }),
    /Публичный почтовый домен/,
  )
  await assert.rejects(
    () => runBackfillMailDomainLinks(store.db, { domain: "mail.ru", counterpartyId: "cp-eag", apply: false }),
    /Публичный почтовый домен/,
  )

  // Dry-run
  const dryReport = await runBackfillMailDomainLinks(store.db, {
    domain: "eag.su",
    counterpartyId: "cp-eag",
    apply: false,
  })
  assert.equal(dryReport.mode, "dry-run")
  assert.equal(dryReport.eligibleCount, 1)
  assert.equal(dryReport.linkedCount, 0)
  assert.equal(dryReport.skippedUkStaff, 1)
  assert.equal(dryReport.skippedServiceMailbox, 1)
  assert.equal(store.links.length, 0)

  // Первый apply
  const applyReport1 = await runBackfillMailDomainLinks(store.db, {
    domain: "eag.su",
    counterpartyId: "cp-eag",
    apply: true,
  })
  assert.equal(applyReport1.mode, "apply")
  assert.equal(applyReport1.linkedCount, 1)
  assert.equal(store.links.length, 1)
  assert.equal(store.messages.get("cli-m-1")?.triageStatus, "MATCHED")
  assert.equal(store.publications.length, 0)

  // Повторный apply — идемпотентный (0 дублей)
  const applyReport2 = await runBackfillMailDomainLinks(store.db, {
    domain: "eag.su",
    counterpartyId: "cp-eag",
    apply: true,
  })
  assert.equal(applyReport2.eligibleCount, 0)
  assert.equal(applyReport2.linkedCount, 0)
  assert.equal(store.links.length, 1)
})
