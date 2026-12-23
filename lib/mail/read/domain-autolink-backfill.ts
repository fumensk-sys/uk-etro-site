/**
 * Безопасный, атомарный и идемпотентный допрогон (backfill) уже полученных входящих писем
 * по правилам автопривязки домена отправителя (`mail.domain_autolink_rules`).
 *
 * Гарантии:
 * - Проверяются только `state === "COMPLETE"` и `direction === "INBOUND"` письма.
 * - Проверяется строго домен отправителя (`fromAddress`), никогда — `To`/`Cc`.
 * - Исключаются служебные ящики УК (`mail.mailbox_tags`, в т. ч. `uk_zayavka@eag.su`),
 *   технические адреса (`connector-archive@uketro.ru`), собственные домены УК и адреса
 *   активных сотрудников УК (когда `excludeUkStaff = true`).
 * - Письма с уже существующей ручной или автоматической связью, а также `MATCHED`/`DISMISSED`/`AMBIGUOUS`
 *   никогда не перезаписываются.
 * - Создаёт только `MailLink` (`method: "AUTO"`) и переводит `triageStatus` в `MATCHED`.
 * - НИКОГДА не создаёт `MailTenantPublication` (не публикует письма арендатору).
 */
import type { PrismaClient } from "@prisma/client"
import { ApiError } from "@/lib/api/errors"
import { audit } from "@/lib/audit/log"
import {
  MAIL_DOMAIN_AUTOLINK_SETTING_KEY,
  evaluateDomainAutolink,
  normalizeAutolinkDomain,
  resolveOwnDomains,
  type MailDomainAutolinkRule,
} from "@/lib/mail/domain-autolink"
import { readActiveUkStaffEmails, readDomainAutolinkRules } from "@/lib/mail/domain-autolink-settings"
import { readMailboxTags } from "@/lib/mail/mailbox-tags-settings"

type Actor = { id: string } | null
type AuditMeta = { ip?: string | null; userAgent?: string | null }

export type BackfillSampleItem = {
  id: string
  subject: string
  fromAddress: string
  sentAt: string | null
  receivedAt: string
  domain: string
  counterpartyId: string
  counterpartyName: string
}

export type BackfillRuleCount = {
  domain: string
  counterpartyId: string
  counterpartyName: string
  eligibleCount: number
  linkedCount: number
}

export type DomainAutolinkBackfillReport = {
  dryRun: boolean
  scannedCount: number
  eligibleCount: number
  linkedCount: number
  skippedAlreadyLinked: number
  skippedUkStaff: number
  skippedServiceMailbox: number
  skippedDismissed: number
  skippedAmbiguous: number
  byRule: BackfillRuleCount[]
  sample: BackfillSampleItem[]
}

export type DomainAutolinkBackfillOptions = {
  /** Ограничить допрогон конкретным доменом правила (опционально). */
  domain?: string
  /** Ограничить допрогон правилами конкретного контрагента (опционально). */
  counterpartyId?: string
  /** По умолчанию `true` — только подсчёт без записи. */
  dryRun?: boolean
  actor?: Actor
  meta?: AuditMeta
  ownDomains?: readonly string[]
}

function hasBlockingLink(
  links: ReadonlyArray<{
    counterpartyId: string | null
    staffUserId?: string | null
    departmentId?: string | null
  }>,
): boolean {
  return links.some((link) => Boolean(link.counterpartyId || link.staffUserId || link.departmentId))
}

export async function runDomainAutolinkBackfill(
  db: PrismaClient,
  options: DomainAutolinkBackfillOptions = {},
): Promise<DomainAutolinkBackfillReport> {
  const dryRun = options.dryRun !== false
  const ownDomainsList = options.ownDomains ?? resolveOwnDomains()
  const filterCounterpartyId = options.counterpartyId?.trim() || undefined
  const filterDomain = options.domain ? normalizeAutolinkDomain(options.domain) : undefined
  if (options.domain && !filterDomain) {
    throw new ApiError(400, "VALIDATION_ERROR", "Укажите корректный домен для допрогона, например eag.su.")
  }

  const allRules = await readDomainAutolinkRules(db, ownDomainsList)
  const selectedRules = allRules.filter((rule) => {
    if (filterCounterpartyId && rule.counterpartyId !== filterCounterpartyId) return false
    if (filterDomain && rule.domain !== filterDomain) return false
    return true
  })

  if (selectedRules.length === 0) {
    return {
      dryRun,
      scannedCount: 0,
      eligibleCount: 0,
      linkedCount: 0,
      skippedAlreadyLinked: 0,
      skippedUkStaff: 0,
      skippedServiceMailbox: 0,
      skippedDismissed: 0,
      skippedAmbiguous: 0,
      byRule: [],
      sample: [],
    }
  }

  const cpIds = [...new Set(selectedRules.map((rule) => rule.counterpartyId))]
  const counterparties = await db.counterparty.findMany({
    where: { id: { in: cpIds }, isArchived: false },
    select: { id: true, name: true },
  })
  const cpNameById = new Map(counterparties.map((cp) => [cp.id, cp.name]))
  const activeRules: MailDomainAutolinkRule[] = selectedRules.filter((rule) => cpNameById.has(rule.counterpartyId))

  if (activeRules.length === 0) {
    return {
      dryRun,
      scannedCount: 0,
      eligibleCount: 0,
      linkedCount: 0,
      skippedAlreadyLinked: 0,
      skippedUkStaff: 0,
      skippedServiceMailbox: 0,
      skippedDismissed: 0,
      skippedAmbiguous: 0,
      byRule: [],
      sample: [],
    }
  }

  const [mailboxTags, ukStaffEmails] = await Promise.all([readMailboxTags(db), readActiveUkStaffEmails(db)])

  const candidates = await db.mailMessage.findMany({
    where: {
      state: "COMPLETE",
      direction: "INBOUND",
      OR: activeRules.map((rule) => ({
        fromAddress: { endsWith: `@${rule.domain}`, mode: "insensitive" as const },
      })),
    },
    orderBy: [{ sentAt: { sort: "desc", nulls: "last" } }, { receivedAt: "desc" }],
    select: {
      id: true,
      subject: true,
      fromAddress: true,
      sentAt: true,
      receivedAt: true,
      direction: true,
      triageStatus: true,
      links: {
        select: {
          counterpartyId: true,
          staffUserId: true,
          departmentId: true,
        },
      },
    },
  })

  let skippedAlreadyLinked = 0
  let skippedUkStaff = 0
  let skippedServiceMailbox = 0
  let skippedDismissed = 0
  let skippedAmbiguous = 0

  type EligibleRow = {
    id: string
    subject: string
    fromAddress: string
    sentAt: Date | null
    receivedAt: Date
    rule: MailDomainAutolinkRule
    counterpartyName: string
  }

  const eligible: EligibleRow[] = []
  const ruleStats = new Map<string, BackfillRuleCount>(
    activeRules.map((rule) => [
      rule.domain,
      {
        domain: rule.domain,
        counterpartyId: rule.counterpartyId,
        counterpartyName: cpNameById.get(rule.counterpartyId) ?? "",
        eligibleCount: 0,
        linkedCount: 0,
      },
    ]),
  )

  for (const message of candidates) {
    const decision = evaluateDomainAutolink({
      direction: message.direction,
      fromAddress: message.fromAddress,
      rules: activeRules,
      ownDomains: ownDomainsList,
      mailboxTags,
      ukStaffEmails,
    })

    if (!decision.matched) {
      if (decision.reason === "uk_staff") skippedUkStaff += 1
      else if (
        decision.reason === "service_mailbox" ||
        decision.reason === "technical_mailbox" ||
        decision.reason === "own_domain"
      ) {
        skippedServiceMailbox += 1
      }
      continue
    }

    if (hasBlockingLink(message.links) || message.triageStatus === "MATCHED") {
      skippedAlreadyLinked += 1
      continue
    }
    if (message.triageStatus === "DISMISSED") {
      skippedDismissed += 1
      continue
    }
    if (message.triageStatus === "AMBIGUOUS") {
      skippedAmbiguous += 1
      continue
    }

    const counterpartyName = cpNameById.get(decision.rule.counterpartyId) ?? ""
    eligible.push({
      id: message.id,
      subject: message.subject,
      fromAddress: message.fromAddress,
      sentAt: message.sentAt,
      receivedAt: message.receivedAt,
      rule: decision.rule,
      counterpartyName,
    })
    const stat = ruleStats.get(decision.rule.domain)
    if (stat) stat.eligibleCount += 1
  }

  const sample: BackfillSampleItem[] = eligible.slice(0, 10).map((item) => ({
    id: item.id,
    subject: item.subject,
    fromAddress: item.fromAddress,
    sentAt: item.sentAt ? item.sentAt.toISOString() : null,
    receivedAt: item.receivedAt.toISOString(),
    domain: item.rule.domain,
    counterpartyId: item.rule.counterpartyId,
    counterpartyName: item.counterpartyName,
  }))

  if (dryRun || eligible.length === 0) {
    return {
      dryRun,
      scannedCount: candidates.length,
      eligibleCount: eligible.length,
      linkedCount: 0,
      skippedAlreadyLinked,
      skippedUkStaff,
      skippedServiceMailbox,
      skippedDismissed,
      skippedAmbiguous,
      byRule: [...ruleStats.values()],
      sample,
    }
  }

  const eligibleById = new Map(eligible.map((item) => [item.id, item]))
  let linkedCount = 0

  await db.$transaction(async (tx) => {
    // Повторная проверка внутри транзакции защищает от гонки с ручной привязкой или параллельным допрогоном.
    const fresh = await tx.mailMessage.findMany({
      where: {
        id: { in: eligible.map((item) => item.id) },
        state: "COMPLETE",
        direction: "INBOUND",
        triageStatus: { in: ["PENDING", "UNMATCHED"] },
        links: {
          none: {
            OR: [{ counterpartyId: { not: null } }, { staffUserId: { not: null } }, { departmentId: { not: null } }],
          },
        },
      },
      select: { id: true },
    })

    const toLink = fresh
      .map((row) => eligibleById.get(row.id))
      .filter((item): item is EligibleRow => Boolean(item))

    if (toLink.length === 0) return

    const created = await tx.mailLink.createMany({
      data: toLink.map((item) => ({
        messageId: item.id,
        counterpartyId: item.rule.counterpartyId,
        method: "AUTO" as const,
      })),
      skipDuplicates: true,
    })

    linkedCount = created.count

    await tx.mailMessage.updateMany({
      where: {
        id: { in: toLink.map((item) => item.id) },
        triageStatus: { in: ["PENDING", "UNMATCHED"] },
      },
      data: { triageStatus: "MATCHED" },
    })

    for (const item of toLink) {
      const stat = ruleStats.get(item.rule.domain)
      if (stat) stat.linkedCount += 1
    }

    if (linkedCount > 0 && tx.auditLog && typeof tx.auditLog.create === "function") {
      const domainsLabel = [...new Set(toLink.map((item) => `@${item.rule.domain}`))].join(", ")
      await audit(
        {
          actorId: options.actor?.id ?? null,
          action: "mail.autolink.backfill",
          entity: filterCounterpartyId ? "Counterparty" : "SiteSetting",
          entityId: filterCounterpartyId ?? MAIL_DOMAIN_AUTOLINK_SETTING_KEY,
          after: {
            domain: filterDomain ?? null,
            counterpartyId: filterCounterpartyId ?? null,
            linkedCount,
            byRule: [...ruleStats.values()].filter((row) => row.linkedCount > 0),
            sampleMessageIds: toLink.slice(0, 50).map((item) => item.id),
          },
          reason: `Допрогон автопривязки ранее полученных писем по доменам ${domainsLabel}`,
          meta: options.meta,
        },
        tx,
      )
    }
  })

  return {
    dryRun: false,
    scannedCount: candidates.length,
    eligibleCount: eligible.length,
    linkedCount,
    skippedAlreadyLinked,
    skippedUkStaff,
    skippedServiceMailbox,
    skippedDismissed,
    skippedAmbiguous,
    byRule: [...ruleStats.values()],
    sample,
  }
}
