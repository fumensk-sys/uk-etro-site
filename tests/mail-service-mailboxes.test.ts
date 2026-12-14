import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import type { PrismaClient } from "@prisma/client"
import { formatParticipantLabel, senderName } from "../components/mail/mail-shared"
import { createFsBlobStore } from "../lib/mail/ingest/blob-store"
import { createIngestHandlers } from "../lib/mail/ingest/handlers"
import type { MessageRequest } from "../lib/mail/ingest/schema"
import { evaluatePublishGuard } from "../lib/mail/publish-guard"
import { externalAddresses, matchMessage, ownDomains } from "../lib/mail/read/matching"
import {
  classifyMailDirection,
  isOwnMailAddress,
  isUkServiceMailbox,
  ukServiceMailboxLabel,
} from "../lib/mail/service-mailboxes"
import { siteConfig } from "../lib/site-config"
import { createMemoryIngestRepository } from "./support/ingest-memory-repository"

const sha = (value: string) => createHash("sha256").update(value).digest("hex")

function makeIngestPayload(overrides: {
  key: string
  from: string
  to: string[]
  cc?: string[]
  direction?: "INBOUND" | "OUTBOUND" | "INTERNAL" | "UNKNOWN"
}): MessageRequest {
  return {
    schemaVersion: 1,
    connectorId: "exchange-lan",
    source: { key: "zayavka-mailbox", kind: "EXCHANGE_MAILBOX" },
    item: {
      key: overrides.key,
      folder: "inbox",
      receivedAt: "2026-12-13T10:00:00+07:00",
      rawSha256: sha(overrides.key),
      rawSize: 1024,
    },
    message: {
      messageId: `<${overrides.key}@uketro.ru>`,
      inReplyTo: null,
      references: [],
      date: "2026-12-13T10:00:00+07:00",
      subject: "Заявка на ремонт освещения",
      from: { address: overrides.from, name: null },
      replyTo: [],
      to: overrides.to.map((address) => ({ address, name: null })),
      cc: (overrides.cc ?? []).map((address) => ({ address, name: null })),
      direction: overrides.direction ?? "UNKNOWN",
      text: "Просим заменить лампу в офисе 204.",
      html: null,
      attachments: [],
    },
  }
}

test("siteConfig и реестр служебных адресов содержат uk_zayavka@uketro.ru", () => {
  assert.equal(siteConfig.requestsEmail, "uk_zayavka@uketro.ru")
  assert.equal(siteConfig.requestsEmailHref, "mailto:uk_zayavka@uketro.ru")
  assert.equal(isUkServiceMailbox("uk_zayavka@uketro.ru"), true)
  assert.equal(isUkServiceMailbox("  UK_ZAYAVKA@UKETRO.RU "), true)
  assert.equal(isUkServiceMailbox("arenda@uketro.ru"), true)
  assert.equal(isUkServiceMailbox("51@uketro.ru"), true)
  assert.equal(ukServiceMailboxLabel("uk_zayavka@uketro.ru"), "Приём заявок УК")
  assert.equal(
    isOwnMailAddress("uk_zayavka@uketro.ru", ["custom.example"]),
    true,
    "служебный ящик УК всегда считается своим даже при нестандартном MAIL_OWN_DOMAINS",
  )
  assert.equal(
    formatParticipantLabel({ name: null, address: "uk_zayavka@uketro.ru" }),
    "Приём заявок УК <uk_zayavka@uketro.ru>",
  )
  assert.equal(
    senderName({ fromName: null, fromAddress: "uk_zayavka@uketro.ru" }),
    "Приём заявок УК (uk_zayavka@uketro.ru)",
  )
})

test("сценарий 1 (INBOUND): входящее от внешнего отправителя на uk_zayavka@uketro.ru → INBOUND, автоподбор по внешнему отправителю", async () => {
  const domains = ownDomains({})

  // Классификация направления
  assert.equal(
    classifyMailDirection({
      fromAddress: "client@tenant-firm.ru",
      recipients: ["uk_zayavka@uketro.ru"],
      ownDomains: domains,
      declaredDirection: "UNKNOWN",
    }),
    "INBOUND",
  )

  // Автоподбор внешних адресов: uk_zayavka@uketro.ru исключён, остаётся только внешний отправитель
  assert.deepEqual(
    externalAddresses(["client@tenant-firm.ru", "UK_ZAYAVKA@uketro.ru"], domains),
    ["client@tenant-firm.ru"],
  )
  assert.deepEqual(
    externalAddresses(["client@tenant-firm.ru", "uk_zayavka@uketro.ru"], ["other-domain.test"]),
    ["client@tenant-firm.ru"],
    "uk_zayavka@uketro.ru никогда не матчится как контрагент",
  )

  // Приём через ingest handler: сохраняет direction = INBOUND
  const root = mkdtempSync(path.join(tmpdir(), "ingest-zayavka-in-"))
  const memory = createMemoryIngestRepository()
  const handlers = createIngestHandlers({ repo: memory.repo, blobs: createFsBlobStore(() => root) })
  const payload = makeIngestPayload({
    key: "zayavka-inbound-1",
    from: "client@tenant-firm.ru",
    to: ["uk_zayavka@uketro.ru"],
    direction: "UNKNOWN",
  })
  const res = await handlers.postMessage({
    request: new Request("https://p.test/api/ingest/v1/messages", { method: "POST", body: JSON.stringify(payload) }),
    params: {},
  })
  assert.equal(res.status, 201)
  const stored = [...memory.messages.values()][0]
  assert.equal(stored.direction, "INBOUND")

  // Проверка matchMessage: ищет контрагента строго по client@tenant-firm.ru и связывает AUTO
  let queriedAddresses: string[] = []
  let createdLink: { counterpartyId: string; method: string } | null = null
  const fakeDb = {
    mailMessage: {
      findUnique: async () => ({
        id: "m-in-1",
        state: "COMPLETE",
        triageStatus: "PENDING",
        inReplyTo: null,
        references: [],
        fromAddress: "client@tenant-firm.ru",
        participants: [
          { address: "client@tenant-firm.ru" },
          { address: "uk_zayavka@uketro.ru" },
        ],
      }),
      updateMany: async () => ({ count: 1 }),
    },
    mailLink: {
      findMany: async () => [],
      upsert: async ({ create }: { create: { counterpartyId: string; method: string } }) => {
        createdLink = create
      },
    },
    $queryRaw: async (_strings: TemplateStringsArray, ...values: unknown[]) => {
      queriedAddresses = (values[0] as string[]) ?? []
      return queriedAddresses.includes("client@tenant-firm.ru") ? [{ id: "cp-tenant-1" }] : []
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(fakeDb),
  }
  const status = await matchMessage(fakeDb as unknown as PrismaClient, "m-in-1", domains)
  assert.equal(status, "MATCHED")
  assert.deepEqual(queriedAddresses, ["client@tenant-firm.ru"])
  assert.deepEqual(createdLink, { messageId: "m-in-1", counterpartyId: "cp-tenant-1", method: "AUTO" })
})

test("сценарий 2 (OUTBOUND): исходящее с uk_zayavka@uketro.ru наружу → OUTBOUND", async () => {
  const domains = ownDomains({})

  assert.equal(
    classifyMailDirection({
      fromAddress: "uk_zayavka@uketro.ru",
      recipients: ["client@tenant-firm.ru", "master@uketro.ru"],
      ownDomains: domains,
      declaredDirection: "UNKNOWN",
    }),
    "OUTBOUND",
  )

  assert.deepEqual(
    externalAddresses(["uk_zayavka@uketro.ru", "client@tenant-firm.ru", "master@uketro.ru"], domains),
    ["client@tenant-firm.ru"],
  )

  const root = mkdtempSync(path.join(tmpdir(), "ingest-zayavka-out-"))
  const memory = createMemoryIngestRepository()
  const handlers = createIngestHandlers({ repo: memory.repo, blobs: createFsBlobStore(() => root) })
  const payload = makeIngestPayload({
    key: "zayavka-outbound-1",
    from: "uk_zayavka@uketro.ru",
    to: ["client@tenant-firm.ru"],
    cc: ["master@uketro.ru"],
    direction: "UNKNOWN",
  })
  const res = await handlers.postMessage({
    request: new Request("https://p.test/api/ingest/v1/messages", { method: "POST", body: JSON.stringify(payload) }),
    params: {},
  })
  assert.equal(res.status, 201)
  const stored = [...memory.messages.values()][0]
  assert.equal(stored.direction, "OUTBOUND")

  // publishGuard не считает uk_zayavka@uketro.ru посторонним доменом
  const guard = evaluatePublishGuard({
    fromAddress: "uk_zayavka@uketro.ru",
    participants: [
      { role: "FROM", address: "uk_zayavka@uketro.ru" },
      { role: "TO", address: "client@tenant-firm.ru" },
    ],
    subject: "Статус заявки",
    bodyText: "Мастер выехал на объект.",
    includeBody: true,
    attachments: [],
    selectedAttachmentIds: [],
    ownDomains: ["uketro.ru"],
    counterpartyEmails: ["client@tenant-firm.ru"],
  })
  assert.equal(guard.requiresForeignDomainConfirmation, false)
  assert.equal(guard.canPublish, true)
})

test("сценарий 3 (INTERNAL): переписка между сотрудниками УК и uk_zayavka@uketro.ru → INTERNAL, контрагент не матчится", async () => {
  const domains = ownDomains({})

  // Сотрудник УК → uk_zayavka@uketro.ru
  assert.equal(
    classifyMailDirection({
      fromAddress: "engineer@uketro.ru",
      recipients: ["uk_zayavka@uketro.ru"],
      ownDomains: domains,
      declaredDirection: "UNKNOWN",
    }),
    "INTERNAL",
  )

  // uk_zayavka@uketro.ru → сотрудник УК + arenda@uketro.ru
  assert.equal(
    classifyMailDirection({
      fromAddress: "uk_zayavka@uketro.ru",
      recipients: ["engineer@uketro.ru", "arenda@uketro.ru"],
      ownDomains: domains,
      declaredDirection: "UNKNOWN",
    }),
    "INTERNAL",
  )

  assert.deepEqual(externalAddresses(["engineer@uketro.ru", "uk_zayavka@uketro.ru"], domains), [])

  const root = mkdtempSync(path.join(tmpdir(), "ingest-zayavka-int-"))
  const memory = createMemoryIngestRepository()
  const handlers = createIngestHandlers({ repo: memory.repo, blobs: createFsBlobStore(() => root) })
  const payload = makeIngestPayload({
    key: "zayavka-internal-1",
    from: "engineer@uketro.ru",
    to: ["uk_zayavka@uketro.ru"],
    cc: ["51@uketro.ru"],
    direction: "UNKNOWN",
  })
  const res = await handlers.postMessage({
    request: new Request("https://p.test/api/ingest/v1/messages", { method: "POST", body: JSON.stringify(payload) }),
    params: {},
  })
  assert.equal(res.status, 201)
  const stored = [...memory.messages.values()][0]
  assert.equal(stored.direction, "INTERNAL")
})
