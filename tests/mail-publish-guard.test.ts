import assert from "node:assert/strict"
import test from "node:test"
import type { PrismaClient } from "@prisma/client"
import { ApiError } from "../lib/api/errors"
import {
  evaluatePublishGuard,
  findInternalMarkers,
  findMonetaryMatches,
  isEditableEventTarget,
  resolvePublishSelection,
} from "../lib/mail/publish-guard"
import { publishMail } from "../lib/mail/read/publication"

// Защита публикаций писем арендатору (publish-guard): карантин, посторонние домены, суммы, маркеры «внутреннее».

test("publish-guard: quarantined, rejected and unscanned attachments are strictly blocked", () => {
  const result = evaluatePublishGuard({
    participants: [{ role: "FROM", address: "director@romashka.ru" }],
    subject: "Счёт за ноябрь",
    bodyText: "Направляем акт.",
    includeBody: false,
    attachments: [
      { id: "a-clean", fileName: "act.pdf", state: "STORED", scanStatus: "CLEAN" },
      { id: "a-quar", fileName: "bad.exe", state: "QUARANTINED", scanStatus: "INFECTED" },
      { id: "a-pending", fileName: "scan.pdf", state: "AWAITING_UPLOAD", scanStatus: "NOT_SCANNED" },
    ],
    selectedAttachmentIds: ["a-clean", "a-quar", "a-pending"],
    ownDomains: ["uketro.ru"],
    counterpartyEmails: ["buh@romashka.ru"],
  })
  assert.equal(result.canPublish, false)
  assert.deepEqual(
    result.blockedAttachments.map((item) => item.id),
    ["a-quar", "a-pending"],
  )
  // Не выбранные карантинные вложения публикацию не блокируют.
  const cleanOnly = evaluatePublishGuard({
    participants: [{ role: "FROM", address: "director@romashka.ru" }],
    subject: "Акт",
    bodyText: "",
    includeBody: false,
    attachments: [
      { id: "a-clean", fileName: "act.pdf", state: "STORED", scanStatus: "CLEAN" },
      { id: "a-quar", fileName: "bad.exe", state: "QUARANTINED", scanStatus: "INFECTED" },
    ],
    selectedAttachmentIds: ["a-clean"],
    ownDomains: ["uketro.ru"],
    counterpartyEmails: ["buh@romashka.ru"],
  })
  assert.equal(cleanOnly.canPublish, true)
  assert.equal(cleanOnly.blockedAttachments.length, 0)
})

test("publish-guard: own domains and counterparty corporate domain pass; foreign domain requires explicit confirmation", () => {
  const sameDomain = evaluatePublishGuard({
    participants: [
      { role: "FROM", address: "arenda@uketro.ru" },
      { role: "TO", address: "office@romashka-nsk.ru" },
      { role: "CC", address: "sub@branch.romashka-nsk.ru" },
    ],
    includeBody: true,
    bodyText: "Просим подтвердить получение акта.",
    attachments: [],
    selectedAttachmentIds: [],
    ownDomains: ["uketro.ru"],
    counterpartyEmails: ["director@romashka-nsk.ru"],
  })
  assert.equal(sameDomain.requiresForeignDomainConfirmation, false)
  assert.equal(sameDomain.canPublish, true)

  // Публичный домен (mail.ru): чужой адрес на том же mail.ru считается посторонним!
  const publicForeign = evaluatePublishGuard({
    participants: [
      { role: "FROM", address: "ivanov@mail.ru" },
      { role: "CC", address: "stranger@mail.ru" },
    ],
    includeBody: true,
    bodyText: "Добрый день.",
    attachments: [],
    selectedAttachmentIds: [],
    ownDomains: ["uketro.ru"],
    counterpartyEmails: ["ivanov@mail.ru"],
  })
  assert.equal(publicForeign.requiresForeignDomainConfirmation, true)
  assert.deepEqual(publicForeign.foreignAddresses, ["stranger@mail.ru"])
  assert.equal(publicForeign.canPublish, false)

  // С явным подтверждением allowForeignDomain публикация разрешается.
  const confirmed = evaluatePublishGuard({
    participants: [
      { role: "FROM", address: "arenda@uketro.ru" },
      { role: "TO", address: "audit@third-party.org" },
    ],
    includeBody: true,
    bodyText: "Добрый день.",
    attachments: [],
    selectedAttachmentIds: [],
    ownDomains: ["uketro.ru"],
    counterpartyEmails: ["info@romashka-nsk.ru"],
    allowForeignDomain: true,
  })
  assert.equal(confirmed.requiresForeignDomainConfirmation, true)
  assert.deepEqual(confirmed.foreignDomains, ["third-party.org"])
  assert.equal(confirmed.canPublish, true)
})

test("publish-guard: detects monetary amounts and internal markers in published text only", () => {
  assert.deepEqual(findMonetaryMatches("Сумма 12 500,50 ₽ и 45000 руб. за месяц"), ["12 500,50 ₽", "45000 руб."])
  assert.deepEqual(findInternalMarkers("Внутреннее письмо, ДСП — не пересылать арендатору"), [
    "внутреннее",
    "ДСП",
    "не пересылать",
  ])

  // Если включена выдержка без сумм, суммы в скрытом полном теле не мешают.
  const excerptOnly = evaluatePublishGuard({
    participants: [{ role: "FROM", address: "info@romashka.ru" }],
    subject: "График работ",
    bodyText: "Внутреннее: штраф 150 000 ₽",
    includeBody: false,
    customExcerpt: "Работы пройдут во вторник в 10:00.",
    attachments: [],
    selectedAttachmentIds: [],
    ownDomains: ["uketro.ru"],
    counterpartyEmails: ["info@romashka.ru"],
  })
  assert.equal(excerptOnly.monetaryMatches.length, 0)
  assert.equal(excerptOnly.internalMarkers.length, 0)

  // При публикации полного тела предупреждения срабатывают.
  const fullBody = evaluatePublishGuard({
    participants: [{ role: "FROM", address: "info@romashka.ru" }],
    subject: "Расчёт",
    bodyText: "Внутреннее согласование: 150 000 ₽",
    includeBody: true,
    attachments: [],
    selectedAttachmentIds: [],
    ownDomains: ["uketro.ru"],
    counterpartyEmails: ["info@romashka.ru"],
  })
  assert.ok(fullBody.warnings.some((item) => item.code === "MONETARY_AMOUNT"))
  assert.ok(fullBody.warnings.some((item) => item.code === "INTERNAL_MARKER"))
})

test("server publishMail enforces foreign domain confirmation with 409 unless allowForeignDomain is true", async () => {
  const publications: unknown[] = []
  const db = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
    auditLog: { create: async () => undefined },
    mailMessage: {
      findFirst: async () => ({
        id: "m1",
        fromAddress: "stranger@competitor.ru",
        subject: "Договор",
        text: "Текст",
        participants: [
          { role: "FROM", address: "stranger@competitor.ru", name: "Сторонний" },
          { role: "TO", address: "arenda@uketro.ru", name: "УК" },
        ],
      }),
    },
    mailLink: { findMany: async () => [{ counterpartyId: "c1", requestId: null }] },
    counterparty: {
      findUnique: async () => ({
        id: "c1",
        portalUserId: "u-tenant",
        emails: ["office@romashka.ru"],
        contacts: [],
        portalUser: { email: "tenant@romashka.ru" },
      }),
    },
    mailAttachment: { findMany: async () => [] },
    mailTenantPublication: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        publications.push(data)
        return {
          id: "p1",
          ...data,
          publishedAt: new Date("2026-12-01T00:00:00Z"),
          revokedAt: null,
          counterparty: { name: "ООО Ромашка" },
        }
      },
    },
  } as unknown as PrismaClient

  const officer = { id: "u-officer", role: "CONTRACT_OFFICER" }
  await assert.rejects(
    publishMail(db, officer, "m1", { counterpartyId: "c1", includeBody: true, attachmentIds: [] }),
    (error: unknown) =>
      error instanceof ApiError && error.status === 409 && error.code === "FOREIGN_DOMAIN_CONFIRMATION_REQUIRED",
  )
  assert.equal(publications.length, 0)

  await publishMail(db, officer, "m1", {
    counterpartyId: "c1",
    includeBody: true,
    attachmentIds: [],
    allowForeignDomain: true,
  })
  assert.equal(publications.length, 1)
})

test("hotkey guard ignores input, textarea, select and contenteditable elements", () => {
  assert.equal(isEditableEventTarget({ tagName: "INPUT" } as unknown as EventTarget), true)
  assert.equal(isEditableEventTarget({ tagName: "textarea" } as unknown as EventTarget), true)
  assert.equal(isEditableEventTarget({ tagName: "SELECT" } as unknown as EventTarget), true)
  assert.equal(isEditableEventTarget({ tagName: "DIV", isContentEditable: true } as unknown as EventTarget), true)
  assert.equal(isEditableEventTarget({ tagName: "BUTTON", isContentEditable: false } as unknown as EventTarget), false)
  assert.equal(isEditableEventTarget(null), false)
})

test("publish radio mode strictly separates none / full / excerpt and keeps summary consistent", () => {
  // По умолчанию («Без текста» и 0 вложений) — ничего не публикуется.
  const empty = resolvePublishSelection({ textMode: "none", excerpt: "черновик", selectedAttachmentIds: [] })
  assert.equal(empty.valid, false)
  assert.equal(empty.includeBody, false)
  assert.equal(empty.customExcerpt, null)
  assert.equal(empty.summary, "Ничего не выбрано: арендатор ничего не увидит.")

  // «Без текста» с вложениями — публикуются только вложения, черновик выдержки игнорируется.
  const filesOnly = resolvePublishSelection({ textMode: "none", excerpt: "черновик", selectedAttachmentIds: ["a1", "a2"] })
  assert.equal(filesOnly.valid, true)
  assert.equal(filesOnly.includeBody, false)
  assert.equal(filesOnly.customExcerpt, null)
  assert.equal(filesOnly.summary, "Будет опубликовано: без текста, вложений: 2.")

  // «Текст письма целиком» — включает полное тело и сбрасывает выдержку, даже если ранее был введён черновик.
  const full = resolvePublishSelection({ textMode: "full", excerpt: "старая выдержка", selectedAttachmentIds: ["a1"] })
  assert.equal(full.valid, true)
  assert.equal(full.includeBody, true)
  assert.equal(full.customExcerpt, null)
  assert.equal(full.summary, "Будет опубликовано: текст письма целиком, вложений: 1.")

  // «Только выдержка» без текста — блокирует отправку, чтобы строка итога не противоречила режиму.
  const blankExcerpt = resolvePublishSelection({ textMode: "excerpt", excerpt: "   ", selectedAttachmentIds: ["a1"] })
  assert.equal(blankExcerpt.valid, false)
  assert.equal(blankExcerpt.includeBody, false)
  assert.equal(blankExcerpt.customExcerpt, null)
  assert.match(blankExcerpt.summary, /Только выдержка/)

  // «Только выдержка» с текстом — includeBody всегда false, отправляется только выдержка.
  const excerptOk = resolvePublishSelection({
    textMode: "excerpt",
    excerpt: "  Подтверждаем готовность акта.  ",
    selectedAttachmentIds: [],
  })
  assert.equal(excerptOk.valid, true)
  assert.equal(excerptOk.includeBody, false)
  assert.equal(excerptOk.customExcerpt, "Подтверждаем готовность акта.")
  assert.equal(excerptOk.summary, "Будет опубликовано: только выдержка, вложений: 0.")
})

test("server publishMail rejects conflicting includeBody + customExcerpt and inactive portalUser", async () => {
  const db = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
    auditLog: { create: async () => undefined },
    mailMessage: {
      findFirst: async () => ({
        id: "m1",
        fromAddress: "arenda@uketro.ru",
        subject: "Акт",
        text: "Текст",
        participants: [{ role: "FROM", address: "arenda@uketro.ru" }],
      }),
    },
    mailLink: { findMany: async () => [{ counterpartyId: "c1", requestId: null }] },
    counterparty: {
      findUnique: async () => ({
        id: "c1",
        portalUserId: "u-inactive",
        emails: ["office@romashka.ru"],
        contacts: [],
        portalUser: { email: "office@romashka.ru", isActive: false, role: "TENANT" },
      }),
    },
    mailAttachment: { findMany: async () => [] },
    mailTenantPublication: { create: async () => ({}) },
  } as unknown as PrismaClient

  const officer = { id: "u-officer", role: "CONTRACT_OFFICER" }
  await assert.rejects(
    publishMail(db, officer, "m1", {
      counterpartyId: "c1",
      includeBody: true,
      customExcerpt: "Выдержка",
      attachmentIds: [],
    }),
    (error: unknown) => error instanceof ApiError && error.status === 400 && error.code === "CONFLICTING_PUBLISH_MODE",
  )

  await assert.rejects(
    publishMail(db, officer, "m1", {
      counterpartyId: "c1",
      includeBody: true,
      attachmentIds: [],
    }),
    (error: unknown) => error instanceof ApiError && error.status === 409 && error.code === "TENANT_NOT_REGISTERED",
  )
})
