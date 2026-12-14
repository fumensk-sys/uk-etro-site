/**
 * Сопоставление писем с контрагентами (ТЗ 3.6.3–3.6.4).
 *
 * Основания для автоматической связи — только подтверждённые: e-mail контрагента или его контактного лица
 * (импорт 1С / карточка), e-mail учётной записи арендатора, связанной с контрагентом (portalUserId), либо
 * цепочка: письмо отвечает на уже связанное (In-Reply-To / References). Свои адреса (домены УК) не учитываются.
 * Ровно один кандидат — MATCHED и связь AUTO; несколько — AMBIGUOUS; ни одного — UNMATCHED. Оба последних —
 * очередь ручного разбора. Ручные связи не перезаписываются.
 */
import { Prisma, type MailTriageStatus, type PrismaClient } from "@prisma/client"
import { readMailboxTags } from "../mailbox-tags-settings"
import { DEFAULT_MAILBOX_TAGS, isOwnMailAddress, type MailboxTagConfig } from "../service-mailboxes"

export type MatchCandidate = { counterpartyId: string; via: "contact" | "thread" }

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

/** Итог по кандидатам: цепочка с одним контрагентом важнее контактов (ответ в той же переписке). */
export function decideMatch(candidates: MatchCandidate[]): { status: MailTriageStatus; counterpartyId: string | null } {
  const thread = [...new Set(candidates.filter((item) => item.via === "thread").map((item) => item.counterpartyId))]
  if (thread.length === 1) return { status: "MATCHED", counterpartyId: thread[0] }
  const all = [...new Set(candidates.map((item) => item.counterpartyId))]
  if (all.length === 1) return { status: "MATCHED", counterpartyId: all[0] }
  return { status: all.length === 0 ? "UNMATCHED" : "AMBIGUOUS", counterpartyId: null }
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

/** Разбор одного письма; повторный вызов для уже разобранного ничего не меняет. */
export async function matchMessage(
  db: PrismaClient,
  messageId: string,
  domains = ownDomains(),
  mailboxTags?: readonly MailboxTagConfig[],
): Promise<MailTriageStatus | null> {
  const message = await db.mailMessage.findUnique({
    where: { id: messageId },
    select: {
      id: true,
      state: true,
      triageStatus: true,
      inReplyTo: true,
      references: true,
      fromAddress: true,
      participants: { select: { address: true } },
    },
  })
  if (!message || message.state !== "COMPLETE" || message.triageStatus !== "PENDING") return null
  const tags = mailboxTags ?? (await readMailboxTags(db))
  const addresses = externalAddresses([message.fromAddress, ...message.participants.map((item) => item.address)], domains, tags)
  const threadIds = [...new Set([message.inReplyTo, ...message.references].filter((value): value is string => Boolean(value)))]
  const [byContact, byThread] = await Promise.all([contactCandidates(db, addresses), threadCandidates(db, threadIds)])
  const decision = decideMatch([
    ...byContact.map((counterpartyId) => ({ counterpartyId, via: "contact" as const })),
    ...byThread.map((counterpartyId) => ({ counterpartyId, via: "thread" as const })),
  ])
  await db.$transaction(async (tx) => {
    // Условие по статусу — защита от гонки двух обработчиков и от перезаписи ручного разбора.
    const updated = await tx.mailMessage.updateMany({ where: { id: message.id, triageStatus: "PENDING" }, data: { triageStatus: decision.status } })
    if (updated.count === 0 || !decision.counterpartyId) return
    await tx.mailLink.upsert({
      where: { messageId_counterpartyId: { messageId: message.id, counterpartyId: decision.counterpartyId } },
      create: { messageId: message.id, counterpartyId: decision.counterpartyId, method: "AUTO" },
      update: {},
    })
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
  const tags = await readMailboxTags(db)
  for (const { id } of pending) {
    const status = await matchMessage(db, id, domains, tags)
    if (status) report[status] = (report[status] ?? 0) + 1
  }
  return report
}
