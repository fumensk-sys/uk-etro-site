import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import type { PrismaClient } from "@prisma/client"
import { resolveMailboxBadge } from "../components/mail/mail-shared"
import type { Actor } from "../lib/api/with-auth"
import { createFsBlobStore } from "../lib/mail/ingest/blob-store"
import { createIngestHandlers } from "../lib/mail/ingest/handlers"
import type { MessageRequest } from "../lib/mail/ingest/schema"
import {
  MAILBOX_TAGS_SETTING_KEY,
  mailboxTagsSettingSchema,
  parseMailboxTagsSetting,
  readMailboxTags,
  writeMailboxTagsSetting,
} from "../lib/mail/mailbox-tags-settings"
import { evaluatePublishGuard } from "../lib/mail/publish-guard"
import { externalAddresses, matchMessage } from "../lib/mail/read/matching"
import { createMailRoutes } from "../lib/mail/read/routes"
import { listMail } from "../lib/mail/read/service"
import {
  DEFAULT_MAILBOX_TAGS,
  classifyMailDirection,
  isOwnMailAddress,
  isUkServiceMailbox,
  resolveMailboxFilterAddresses,
  resolveMailMailboxPreview,
  type MailboxTagConfig,
} from "../lib/mail/service-mailboxes"
import { createMemoryIngestRepository } from "./support/ingest-memory-repository"

const sha = (value: string) => createHash("sha256").update(value).digest("hex")

test("приоритет алиаса uk_zayavka@eag.su: распознаётся как «Заявки», классифицируется INBOUND и исключается из автоподбора контрагента", async () => {
  const domains = ["uketro.ru"]

  // 1. Дефолтный реестр включает оба алиаса для «Заявки»
  const zayavkaTag = DEFAULT_MAILBOX_TAGS.find((tag) => tag.id === "zayavka")
  assert.ok(zayavkaTag)
  assert.deepEqual(zayavkaTag.aliases, ["uk_zayavka@uketro.ru", "uk_zayavka@eag.su"])
  assert.equal(isUkServiceMailbox("uk_zayavka@eag.su"), true)
  assert.equal(isUkServiceMailbox("UK_ZAYAVKA@EAG.SU"), true)
  assert.equal(isOwnMailAddress("uk_zayavka@eag.su", domains), true)
  // Другой адрес на домене eag.su (напр., АО «Электроагрегат») НЕ становится адресом УК
  assert.equal(isOwnMailAddress("director@eag.su", domains), false)
  assert.equal(isUkServiceMailbox("director@eag.su"), false)

  // 2. Входящее от стороннего клиента на uk_zayavka@eag.su → INBOUND + тег «Кому: Заявки»
  assert.equal(
    classifyMailDirection({
      fromAddress: "client@tenant.ru",
      recipients: ["uk_zayavka@eag.su"],
      ownDomains: domains,
      declaredDirection: "UNKNOWN",
    }),
    "INBOUND",
  )

  const preview = resolveMailMailboxPreview({
    direction: "INBOUND",
    fromAddress: "client@tenant.ru",
    participants: [{ role: "TO", address: "uk_zayavka@eag.su", name: null }],
    ownDomains: domains,
  })
  assert.deepEqual(preview, {
    serviceMailbox: { address: "uk_zayavka@eag.su", label: "Заявки" },
    recipientPreview: null,
  })
  const badge = resolveMailboxBadge({ direction: "INBOUND", ...preview })
  assert.equal(badge?.prefix, "Кому")
  assert.equal(badge?.label, "Заявки")
  assert.equal(badge?.tone, "info")

  // 3. Критичное правило: uk_zayavka@eag.su исключается из externalAddresses,
  // чтобы никогда не привязываться к АО «Электроагрегат» по домену eag.su
  assert.deepEqual(
    externalAddresses(["client@tenant.ru", "uk_zayavka@eag.su"], domains),
    ["client@tenant.ru"],
  )
  // Если пишет сам сотрудник АО «Электроагрегат» на uk_zayavka@eag.su, остаётся только его адрес, не алиас УК
  assert.equal(
    classifyMailDirection({
      fromAddress: "director@eag.su",
      recipients: ["uk_zayavka@eag.su"],
      ownDomains: domains,
      declaredDirection: "UNKNOWN",
    }),
    "INBOUND",
  )
  assert.deepEqual(
    externalAddresses(["director@eag.su", "uk_zayavka@eag.su"], domains),
    ["director@eag.su"],
  )

  // 4. matchMessage не передаёт uk_zayavka@eag.su в поиск контрагентов
  let queried: string[] = []
  const fakeDb = {
    mailMessage: {
      findUnique: async () => ({
        id: "m-eag-alias",
        state: "COMPLETE",
        triageStatus: "PENDING",
        inReplyTo: null,
        references: [],
        fromAddress: "unknown-client@example.org",
        participants: [
          { address: "unknown-client@example.org" },
          { address: "uk_zayavka@eag.su" },
        ],
      }),
      updateMany: async () => ({ count: 1 }),
    },
    mailLink: {
      findMany: async () => [],
      upsert: async () => undefined,
    },
    $queryRaw: async (_strings: TemplateStringsArray, ...values: unknown[]) => {
      queried = (values[0] as string[]) ?? []
      // Имитация: в БД у АО «Электроагрегат» числится ошибочный контакт uk_zayavka@eag.su
      return queried.includes("uk_zayavka@eag.su") ? [{ id: "cp-eag" }] : []
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(fakeDb),
  }
  const triage = await matchMessage(fakeDb as unknown as PrismaClient, "m-eag-alias", domains)
  assert.equal(triage, "UNMATCHED")
  assert.deepEqual(queried, ["unknown-client@example.org"])

  // 5. publishGuard не считает uk_zayavka@eag.su посторонним доменом
  const guard = evaluatePublishGuard({
    fromAddress: "client@tenant.ru",
    participants: [
      { role: "FROM", address: "client@tenant.ru" },
      { role: "TO", address: "uk_zayavka@eag.su" },
    ],
    subject: "Заявка",
    bodyText: "Просим проверить освещение",
    includeBody: true,
    attachments: [],
    selectedAttachmentIds: [],
    ownDomains: domains,
    counterpartyEmails: ["client@tenant.ru"],
  })
  assert.equal(guard.requiresForeignDomainConfirmation, false)
  assert.equal(guard.canPublish, true)
})

test("фильтр по тегу «Заявки» находит письма на оба алиаса: uk_zayavka@uketro.ru и uk_zayavka@eag.su", async () => {
  assert.deepEqual(
    resolveMailboxFilterAddresses({ mailboxTag: "zayavka" }),
    ["uk_zayavka@uketro.ru", "uk_zayavka@eag.su"],
  )
  assert.deepEqual(
    resolveMailboxFilterAddresses({ mailbox: "uk_zayavka@eag.su" }),
    ["uk_zayavka@uketro.ru", "uk_zayavka@eag.su"],
  )

  const baseDate = new Date("2026-12-14T08:00:00Z")
  const rows = [
    {
      id: "m-uketro",
      messageId: "<1@t>",
      inReplyTo: null,
      references: [],
      subject: "Заявка на основной адрес",
      fromAddress: "a@client.ru",
      fromName: null,
      sentAt: baseDate,
      receivedAt: baseDate,
      direction: "INBOUND" as const,
      triageStatus: "UNMATCHED" as const,
      state: "COMPLETE" as const,
      text: "Текст 1",
      _count: { attachments: 0 },
      links: [],
      participants: [{ role: "TO" as const, address: "uk_zayavka@uketro.ru", name: null }],
    },
    {
      id: "m-eag",
      messageId: "<2@t>",
      inReplyTo: null,
      references: [],
      subject: "Заявка на алиас eag.su",
      fromAddress: "b@client.ru",
      fromName: null,
      sentAt: baseDate,
      receivedAt: baseDate,
      direction: "INBOUND" as const,
      triageStatus: "UNMATCHED" as const,
      state: "COMPLETE" as const,
      text: "Текст 2",
      _count: { attachments: 0 },
      links: [],
      participants: [{ role: "TO" as const, address: "uk_zayavka@eag.su", name: null }],
    },
    {
      id: "m-arenda",
      messageId: "<3@t>",
      inReplyTo: null,
      references: [],
      subject: "Вопрос по аренде",
      fromAddress: "c@client.ru",
      fromName: null,
      sentAt: baseDate,
      receivedAt: baseDate,
      direction: "INBOUND" as const,
      triageStatus: "UNMATCHED" as const,
      state: "COMPLETE" as const,
      text: "Текст 3",
      _count: { attachments: 0 },
      links: [],
      participants: [{ role: "TO" as const, address: "arenda@uketro.ru", name: null }],
    },
  ]

  function matches(row: (typeof rows)[number], where: Record<string, unknown>): boolean {
    if (Array.isArray(where.AND)) return where.AND.every((c) => matches(row, c as Record<string, unknown>))
    if (Array.isArray(where.OR)) return where.OR.some((c) => matches(row, c as Record<string, unknown>))
    if ("fromAddress" in where) {
      const eq = (where.fromAddress as { equals?: string }).equals
      return Boolean(eq && row.fromAddress.toLowerCase() === eq.toLowerCase())
    }
    if ("participants" in where) {
      const some = (where.participants as { some?: { address?: { equals?: string } } }).some
      const eq = some?.address?.equals?.toLowerCase()
      return Boolean(eq && row.participants.some((p) => p.address.toLowerCase() === eq))
    }
    return true
  }

  const fakeDb = {
    mailMessage: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => rows.filter((row) => matches(row, where)),
      count: async ({ where }: { where: Record<string, unknown> }) => rows.filter((row) => matches(row, where)).length,
    },
  }

  const res = await listMail(
    fakeDb as unknown as PrismaClient,
    { id: "u-admin", role: "ADMIN" },
    { triage: "queue", mailboxTag: "zayavka" },
    { skip: 0, take: 20 },
  )
  assert.deepEqual(res.items.map((item) => item.id), ["m-uketro", "m-eag"])
  assert.deepEqual(res.items[1]?.serviceMailbox, { address: "uk_zayavka@eag.su", label: "Заявки" })
})

test("настройка тегов ящиков через SiteSetting (mail.mailbox_tags): валидация, запись, чтение, аудит и работа в ingest", async () => {
  // Запрещённый жёлтый тон и дубликат алиаса отклоняются схемой
  assert.equal(
    mailboxTagsSettingSchema.safeParse({
      tags: [{ id: "bad", label: "Тест", tone: "yellow", aliases: ["a@uketro.ru"] }],
    }).success,
    false,
  )
  assert.equal(
    mailboxTagsSettingSchema.safeParse({
      tags: [
        { id: "t1", label: "Один", tone: "info", aliases: ["same@eag.su"] },
        { id: "t2", label: "Два", tone: "payment", aliases: ["SAME@eag.su"] },
      ],
    }).success,
    false,
  )
  assert.equal(
    mailboxTagsSettingSchema.safeParse({
      tags: [{ id: "bad", label: "Архив", tone: "neutral", aliases: ["connector-archive@uketro.ru"] }],
    }).success,
    false,
  )

  // Повреждённое значение откатывается на дефолтный реестр
  assert.equal(parseMailboxTagsSetting(null).tags.length, DEFAULT_MAILBOX_TAGS.length)

  // Запись и чтение из SiteSetting + аудит
  const store = new Map<string, unknown>()
  const audits: Array<{ action: string; entityId: string }> = []
  const db = {
    siteSetting: {
      findUnique: async ({ where }: { where: { key: string } }) =>
        store.has(where.key) ? { value: store.get(where.key) } : null,
      upsert: async ({ where, create, update }: { where: { key: string }; create: { value: unknown }; update: { value: unknown } }) => {
        store.set(where.key, store.has(where.key) ? update.value : create.value)
      },
    },
    auditLog: {
      create: async ({ data }: { data: { action: string; entityId: string } }) => {
        audits.push(data)
      },
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(db),
  }

  const customTags: MailboxTagConfig[] = [
    ...DEFAULT_MAILBOX_TAGS.map((tag) => ({ ...tag, aliases: [...tag.aliases] })),
    {
      id: "dispatch",
      label: "Диспетчер",
      fullLabel: "Диспетчерская УК",
      tone: "warning",
      icon: "inbox",
      aliases: ["disp@partner-legacy.su"],
    },
  ]
  const saved = await writeMailboxTagsSetting({ id: "u-admin" }, { tags: customTags }, {}, db as unknown as PrismaClient)
  assert.equal(saved.tags.length, customTags.length)
  assert.equal(audits.some((a) => a.action === "siteSetting.update" && a.entityId === MAILBOX_TAGS_SETTING_KEY), true)

  const loaded = await readMailboxTags(db as unknown as PrismaClient)
  assert.equal(isUkServiceMailbox("disp@partner-legacy.su", loaded), true)

  // Ingest с динамическим реестром классифицирует входящее на disp@partner-legacy.su как INBOUND
  const root = mkdtempSync(path.join(tmpdir(), "ingest-custom-alias-"))
  const memory = createMemoryIngestRepository()
  const handlers = createIngestHandlers({
    repo: memory.repo,
    blobs: createFsBlobStore(() => root),
    loadMailboxTags: () => readMailboxTags(db as unknown as PrismaClient),
  })
  const payload: MessageRequest = {
    schemaVersion: 1,
    connectorId: "exchange-lan",
    source: { key: "disp-mailbox", kind: "EXCHANGE_MAILBOX" },
    item: {
      key: "disp-1",
      folder: "inbox",
      receivedAt: "2026-12-14T10:00:00+07:00",
      rawSha256: sha("disp-1"),
      rawSize: 512,
    },
    message: {
      messageId: "<disp-1@test>",
      inReplyTo: null,
      references: [],
      date: "2026-12-14T10:00:00+07:00",
      subject: "Аварийная заявка",
      from: { address: "client@tenant.ru", name: null },
      replyTo: [],
      to: [{ address: "disp@partner-legacy.su", name: null }],
      cc: [],
      direction: "UNKNOWN",
      text: "Просим перекрыть воду.",
      html: null,
      attachments: [],
    },
  }
  const ingestRes = await handlers.postMessage({
    request: new Request("https://p.test/api/ingest/v1/messages", { method: "POST", body: JSON.stringify(payload) }),
    params: {},
  })
  assert.equal(ingestRes.status, 201)
  const storedMsg = [...memory.messages.values()][0]
  assert.equal(storedMsg.direction, "INBOUND")

  // GET /api/mail/mailbox-tags: доступно ADMIN и CONTRACT_OFFICER, 404 остальным
  const actors: Record<string, Actor> = {
    admin: { id: "u-admin", role: "ADMIN", email: "a@uketro.ru", firstName: "А", lastName: "А", departmentId: null, sessionId: "s1" },
    officer: { id: "u-off", role: "CONTRACT_OFFICER", email: "o@uketro.ru", firstName: "О", lastName: "О", departmentId: null, sessionId: "s2" },
    emp: { id: "u-emp", role: "EMPLOYEE", email: "e@uketro.ru", firstName: "М", lastName: "М", departmentId: null, sessionId: "s3" },
  }
  const routes = createMailRoutes({
    env: { UKETRO_FEATURE_MAIL: "true" },
    client: db as unknown as PrismaClient,
    loadActor: async (request) => actors[request.headers.get("x-test-actor") ?? ""] ?? null,
  })
  const okOfficer = await routes.mailboxTags(
    new Request("https://uketro.test/api/mail/mailbox-tags", { headers: { "x-test-actor": "officer" } }),
    { params: Promise.resolve({}) },
  )
  assert.equal(okOfficer.status, 200)
  const body = (await okOfficer.json()) as { tags: MailboxTagConfig[] }
  assert.equal(body.tags.some((t) => t.id === "dispatch"), true)

  const deniedEmp = await routes.mailboxTags(
    new Request("https://uketro.test/api/mail/mailbox-tags", { headers: { "x-test-actor": "emp" } }),
    { params: Promise.resolve({}) },
  )
  assert.equal(deniedEmp.status, 404)
})
