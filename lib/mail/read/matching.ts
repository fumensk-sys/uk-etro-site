/**
 * Сопоставление писем с контрагентами (ТЗ 3.6.3–3.6.4).
 *
 * Основания для автоматической связи (в порядке приоритета):
 * 1. Цепочка (In-Reply-To / References) — ответ в уже связанной переписке.
 * 2. Подтверждённый e-mail контрагента, его контактного лица (1С / карточка) или учётной записи арендатора.
 * 3. Правило автопривязки входящих (`INBOUND`) по домену отправителя (`mail.domain_autolink_rules`) —
 *    проверяется строго `fromAddress`, с исключением служебных ящиков УК (`mail.mailbox_tags`),
 *    технических адресов (`connector-archive@uketro.ru`), собственных доменов УК и активных сотрудников УК.
 *
 * Ровно один кандидат — MATCHED и связь AUTO; несколько — AMBIGUOUS; ни одного — UNMATCHED.
 * Ручные связи не перезаписываются; публикация арендатору никогда не создаётся.
 */
import { Prisma, type MailTriageStatus, type PrismaClient } from "@prisma/client"
import { audit } from "@/lib/audit/log"
import { evaluateDomainAutolink, type MailDomainAutolinkRule } from "../domain-autolink"
import { readActiveUkStaffEmails, readDomainAutolinkRules } from "../domain-autolink-settings"
import { readMailboxTags } from "../mailbox-tags-settings"
import { DEFAULT_MAILBOX_TAGS, isOwnMailAddress, type MailboxTagConfig } from "../service-mailboxes"

export type MatchCandidate = { counterpartyId: string; via: "contact" | "thread" | "domain" }

export type MatchDecision = {
  status: MailTriageStatus
  counterpartyId: string | null
  via: "contact" | "thread" | "domain" | null
}

export type MatchMessageOptions = {
  domainRules?: readonly MailDomainAutolinkRule[]
  ukStaffEmails?: ReadonlySet<string>
}

export function ownDomains(env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env): string[] {
  return (env.MAIL_OWN_DOMAINS ?? "uketro.ru")
    .split(",")
    .map((domain) => domain.trim().toLowerCase())
    .filter(Boolean)
}

/**
 * Внешние адреса письма: без своих доменов и без алиасов служебных ящиков УК (напр., uk_zayavka@eag.su),
 * в нижнем регистре, без повторов.
 */
export function externalAddresses(
  addresses: string[],
  domains: string[],
  mailboxTags: readonly MailboxTagConfig[] = DEFAULT_MAILBOX_TAGS,
): string[] {
  const result = new Set<string>()
  for (const raw of addresses) {
    const address = raw.trim().toLowerCase()
    const at = address.lastIndexOf("@")
    if (at <= 0 || at === address.length - 1) continue
    if (isOwnMailAddress(address, domains, mailboxTags)) continue
    result.add(address)
  }
  return [...result]
}

/**
 * Итог по кандидатам:
 * 1) цепочка с одним контрагентом важнее контактов и домена;
 * 2) точный подтверждённый контакт важнее правила по домену;
 * 3) если прямых кандидатов нет — применяется правило автопривязки по домену отправителя.
 */
export function decideMatch(candidates: MatchCandidate[]): MatchDecision {
  const thread = [...new Set(candidates.filter((item) => item.via === "thread").map((item) => item.counterpartyId))]
  if (thread.length === 1) return { status: "MATCHED", counterpartyId: thread[0], via: "thread" }

  const direct = [...new Set(candidates.filter((item) => item.via !== "domain").map((item) => item.counterpartyId))]
  if (direct.length === 1) {
    const via = candidates.some((item) => item.via === "thread" && item.counterpartyId === direct[0]) ? "thread" : "contact"
    return { status: "MATCHED", counterpartyId: direct[0], via }
  }
  if (direct.length > 1) {
    return { status: "AMBIGUOUS", counterpartyId: null, via: null }
  }

  const byDomain = [...new Set(candidates.filter((item) => item.via === "domain").map((item) => item.counterpartyId))]
  if (byDomain.length === 1) return { status: "MATCHED", counterpartyId: byDomain[0], via: "domain" }
  return { status: byDomain.length === 0 ? "UNMATCHED" : "AMBIGUOUS", counterpartyId: null, via: null }
}

type Db = PrismaClient | Prisma.TransactionClient

async function contactCandidates(db: Db, addresses: string[]): Promise<string[]> {
  if (addresses.length === 0) return []
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT c.id FROM "Counterparty" c
     WHERE NOT c."isArchived" AND EXISTS (SELECT 1 FROM unnest(c.emails) e WHERE lower(trim(e)) = ANY(${addresses}::text[]))
    UNION
    SELECT cc."counterpartyId" AS id FROM "CounterpartyContact" cc
      JOIN "Counterparty" c ON c.id = cc."counterpartyId" AND NOT c."isArchived"
     WHERE NOT cc."isArchived" AND EXISTS (SELECT 1 FROM unnest(cc.emails) e WHERE lower(trim(e)) = ANY(${addresses}::text[]))
    UNION
    SELECT c.id FROM "Counterparty" c JOIN "User" u ON u.id = c."portalUserId"
     WHERE NOT c."isArchived" AND u."isActive" AND lower(u.email) = ANY(${addresses}::text[])`
  return rows.map((row) => row.id)
}

async function threadCandidates(db: Db, messageIds: string[]): Promise<string[]> {
  if (messageIds.length === 0) return []
  const links = await db.mailLink.findMany({
    where: { counterpartyId: { not: null }, message: { messageId: { in: messageIds } } },
    select: { counterpartyId: true },
  })
  return [...new Set(links.map((link) => link.counterpartyId as string))]
}

async function isActiveCounterparty(db: Db, counterpartyId: string): Promise<boolean> {
  if (!db || !("counterparty" in db) || !db.counterparty || typeof db.counterparty.findFirst !== "function") {
    return true
  }
  const found = await db.counterparty.findFirst({
    where: { id: counterpartyId, isArchived: false },
    select: { id: true },
  })
  return Boolean(found)
}

/** Разбор одного письма; повторный вызов для уже разобранного ничего не меняет. */
export async function matchMessage(
  db: PrismaClient,
  messageId: string,
  domains = ownDomains(),
  mailboxTags?: readonly MailboxTagConfig[],
  options: MatchMessageOptions = {},
): Promise<MailTriageStatus | null> {
  const message = await db.mailMessage.findUnique({
    where: { id: messageId },
    select: {
      id: true,
      state: true,
      direction: true,
      triageStatus: true,
      inReplyTo: true,
      references: true,
      fromAddress: true,
      participants: { select: { address: true } },
    },
  })
  if (!message || message.state !== "COMPLETE" || message.triageStatus !== "PENDING") return null

  const [tags, domainRules, ukStaffEmails] = await Promise.all([
    mailboxTags ? Promise.resolve(mailboxTags) : readMailboxTags(db),
    options.domainRules ? Promise.resolve(options.domainRules) : readDomainAutolinkRules(db, domains),
    options.ukStaffEmails ? Promise.resolve(options.ukStaffEmails) : readActiveUkStaffEmails(db),
  ])

  const addresses = externalAddresses([message.fromAddress, ...message.participants.map((item) => item.address)], domains, tags)
  const threadIds = [...new Set([message.inReplyTo, ...message.references].filter((value): value is string => Boolean(value)))]
  const [byContact, byThread] = await Promise.all([contactCandidates(db, addresses), threadCandidates(db, threadIds)])

  let matchedDomain: string | null = null
  const domainCandidates: MatchCandidate[] = []
  if (byContact.length === 0 && byThread.length === 0 && domainRules.length > 0) {
    const domainDecision = evaluateDomainAutolink({
      direction: message.direction,
      fromAddress: message.fromAddress,
      rules: domainRules,
      ownDomains: domains,
      mailboxTags: tags,
      ukStaffEmails,
    })
    if (domainDecision.matched && (await isActiveCounterparty(db, domainDecision.rule.counterpartyId))) {
      matchedDomain = domainDecision.domain
      domainCandidates.push({ counterpartyId: domainDecision.rule.counterpartyId, via: "domain" })
    }
  }

  const decision = decideMatch([
    ...byContact.map((counterpartyId) => ({ counterpartyId, via: "contact" as const })),
    ...byThread.map((counterpartyId) => ({ counterpartyId, via: "thread" as const })),
    ...domainCandidates,
  ])

  await db.$transaction(async (tx) => {
    // Защита от перезаписи уже существующей ручной (или любой) привязки к контрагенту.
    if (typeof tx.mailLink.findFirst === "function") {
      const existingCounterpartyLink = await tx.mailLink.findFirst({
        where: { messageId: message.id, counterpartyId: { not: null } },
        select: { id: true },
      })
      if (existingCounterpartyLink) {
        await tx.mailMessage.updateMany({ where: { id: message.id, triageStatus: "PENDING" }, data: { triageStatus: "MATCHED" } })
        return
      }
    }

    // Условие по статусу — защита от гонки двух обработчиков и от перезаписи ручного разбора.
    const updated = await tx.mailMessage.updateMany({
      where: { id: message.id, triageStatus: "PENDING" },
      data: { triageStatus: decision.status },
    })
    if (updated.count === 0 || !decision.counterpartyId) return

    await tx.mailLink.upsert({
      where: { messageId_counterpartyId: { messageId: message.id, counterpartyId: decision.counterpartyId } },
      create: { messageId: message.id, counterpartyId: decision.counterpartyId, method: "AUTO" },
      update: {},
    })

    if (decision.via === "domain" && matchedDomain && tx.auditLog && typeof tx.auditLog.create === "function") {
      await audit(
        {
          actorId: null,
          action: "mail.autolink.domain",
          entity: "MailMessage",
          entityId: message.id,
          before: { triageStatus: "PENDING" },
          after: {
            counterpartyId: decision.counterpartyId,
            method: "AUTO",
            source: "domain_autolink",
            domain: matchedDomain,
            fromAddress: message.fromAddress,
            triageStatus: "MATCHED",
          },
          reason: `Автопривязка входящего письма по домену отправителя @${matchedDomain}`,
        },
        tx,
      )
    }
  })
  return decision.status
}

/** Задача планировщика: пачка неразобранных полностью принятых писем. */
export async function matchPendingMessages(db: PrismaClient, limit = 200): Promise<Record<string, number>> {
  const pending = await db.mailMessage.findMany({
    where: { triageStatus: "PENDING", state: "COMPLETE" },
    orderBy: { receivedAt: "asc" },
    take: limit,
    select: { id: true },
  })
  const report: Record<string, number> = { checked: pending.length, MATCHED: 0, AMBIGUOUS: 0, UNMATCHED: 0 }
  const domains = ownDomains()
  const [tags, domainRules, ukStaffEmails] = await Promise.all([
    readMailboxTags(db),
    readDomainAutolinkRules(db, domains),
    readActiveUkStaffEmails(db),
  ])
  for (const { id } of pending) {
    const status = await matchMessage(db, id, domains, tags, { domainRules, ukStaffEmails })
    if (status) report[status] = (report[status] ?? 0) + 1
  }
  return report
}
