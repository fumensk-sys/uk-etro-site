/**
 * Хранение правил автопривязки входящих писем по домену отправителя в `SiteSetting`
 * (`mail.domain_autolink_rules`) и загрузка активных адресов сотрудников УК.
 *
 * Все изменения пишутся в `AuditLog` (`siteSetting.update`) в той же транзакции.
 */
import { Prisma, type PrismaClient } from "@prisma/client"
import { ApiError } from "@/lib/api/errors"
import { audit } from "@/lib/audit/log"
import { prisma as defaultPrisma } from "@/lib/prisma"
import { STAFF_ROLES } from "@/lib/role-policy"
import {
  MAIL_DOMAIN_AUTOLINK_SETTING_KEY,
  MAX_DOMAIN_AUTOLINK_RULES,
  createMailDomainAutolinkSettingSchema,
  normalizeDomainAutolinkRules,
  parseMailDomainAutolinkSetting,
  resolveOwnDomains,
  validateAutolinkDomain,
  type MailDomainAutolinkRule,
  type StoredMailDomainAutolinkRules,
} from "./domain-autolink"
import { normalizeMailAddress } from "./service-mailboxes"

type Db = PrismaClient | Prisma.TransactionClient
type Actor = { id: string }
type AuditMeta = { ip?: string | null; userAgent?: string | null }

export type DomainAutolinkRuleView = MailDomainAutolinkRule & {
  counterpartyName: string
  counterpartyInn: string | null
  counterpartyArchived: boolean
}

export async function readDomainAutolinkSetting(
  db: Db = defaultPrisma,
  ownDomainsList?: readonly string[],
): Promise<StoredMailDomainAutolinkRules> {
  if (!db || !("siteSetting" in db) || !db.siteSetting || typeof db.siteSetting.findUnique !== "function") {
    return { rules: [] }
  }
  try {
    const row = await db.siteSetting.findUnique({
      where: { key: MAIL_DOMAIN_AUTOLINK_SETTING_KEY },
      select: { value: true },
    })
    return parseMailDomainAutolinkSetting(row?.value, ownDomainsList)
  } catch {
    return { rules: [] }
  }
}

export async function readDomainAutolinkRules(
  db: Db = defaultPrisma,
  ownDomainsList?: readonly string[],
): Promise<MailDomainAutolinkRule[]> {
  return (await readDomainAutolinkSetting(db, ownDomainsList)).rules
}

/**
 * Возвращает множество нормализованных email-адресов активных сотрудников УК
 * (`User.isActive = true` и `User.role in STAFF_ROLES`).
 * Используется для сохранения `INTERNAL` и исключения сотрудников УК на общем домене (например `@eag.su`).
 */
export async function readActiveUkStaffEmails(db: Db = defaultPrisma): Promise<Set<string>> {
  const emails = new Set<string>()
  if (!db || !("user" in db) || !db.user || typeof db.user.findMany !== "function") {
    return emails
  }
  try {
    const rows = await db.user.findMany({
      where: {
        isActive: true,
        role: { in: [...STAFF_ROLES] },
      },
      select: { email: true },
    })
    for (const row of rows) {
      const clean = normalizeMailAddress(row.email)
      if (clean) emails.add(clean)
    }
  } catch {
    // Безопасный fallback для тестовых окружений с частичным моком Prisma.
  }
  return emails
}

async function assertCounterpartiesExist(
  tx: Db,
  counterpartyIds: readonly string[],
): Promise<Map<string, { id: string; name: string; inn: string | null; isArchived: boolean }>> {
  const uniqueIds = [...new Set(counterpartyIds)]
  if (uniqueIds.length === 0) return new Map()
  if (!("counterparty" in tx) || !tx.counterparty || typeof tx.counterparty.findMany !== "function") {
    return new Map()
  }
  const rows = await tx.counterparty.findMany({
    where: { id: { in: uniqueIds } },
    select: { id: true, name: true, inn: true, isArchived: true },
  })
  const byId = new Map(rows.map((row) => [row.id, row]))
  for (const id of uniqueIds) {
    const found = byId.get(id)
    if (!found) {
      throw new ApiError(400, "COUNTERPARTY_NOT_FOUND", "Выбранный контрагент не найден.")
    }
    if (found.isArchived) {
      throw new ApiError(400, "COUNTERPARTY_ARCHIVED", `Контрагент «${found.name}» в архиве: автопривязка по домену недоступна.`)
    }
  }
  return byId
}

export async function writeDomainAutolinkSetting(
  actor: Actor,
  value: { rules: Array<{ domain: string; counterpartyId: string; excludeUkStaff?: boolean }> },
  meta: AuditMeta = {},
  client: PrismaClient = defaultPrisma,
  ownDomainsList?: readonly string[],
): Promise<StoredMailDomainAutolinkRules> {
  const own = ownDomainsList ?? resolveOwnDomains()
  const schema = createMailDomainAutolinkSettingSchema(own)
  const checked = schema.parse(value)
  const next: StoredMailDomainAutolinkRules = {
    rules: normalizeDomainAutolinkRules(checked.rules, own),
  }

  return client.$transaction(async (tx) => {
    await assertCounterpartiesExist(
      tx,
      next.rules.map((rule) => rule.counterpartyId),
    )
    const before = await readDomainAutolinkSetting(tx, own)
    await tx.siteSetting.upsert({
      where: { key: MAIL_DOMAIN_AUTOLINK_SETTING_KEY },
      create: {
        key: MAIL_DOMAIN_AUTOLINK_SETTING_KEY,
        value: next as unknown as Prisma.InputJsonValue,
        updatedById: actor.id,
      },
      update: {
        value: next as unknown as Prisma.InputJsonValue,
        updatedById: actor.id,
      },
    })
    await audit(
      {
        actorId: actor.id,
        action: "siteSetting.update",
        entity: "SiteSetting",
        entityId: MAIL_DOMAIN_AUTOLINK_SETTING_KEY,
        before,
        after: next,
        meta,
      },
      tx,
    )
    return next
  })
}

export async function listDomainAutolinkRuleViews(
  db: PrismaClient = defaultPrisma,
  options: { counterpartyId?: string; ownDomains?: readonly string[] } = {},
): Promise<{
  rules: DomainAutolinkRuleView[]
  takenDomains: Array<{ domain: string; counterpartyId: string; counterpartyName: string }>
}> {
  const own = options.ownDomains ?? resolveOwnDomains()
  const allRules = await readDomainAutolinkRules(db, own)
  const ids = [...new Set(allRules.map((rule) => rule.counterpartyId))]
  const counterparties =
    ids.length > 0 && db.counterparty && typeof db.counterparty.findMany === "function"
      ? await db.counterparty.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true, inn: true, isArchived: true },
        })
      : []
  const byId = new Map(counterparties.map((cp) => [cp.id, cp]))

  const enriched: DomainAutolinkRuleView[] = allRules.map((rule) => {
    const cp = byId.get(rule.counterpartyId)
    return {
      ...rule,
      counterpartyName: cp?.name ?? "Контрагент не найден",
      counterpartyInn: cp?.inn ?? null,
      counterpartyArchived: cp?.isArchived ?? false,
    }
  })

  const filtered = options.counterpartyId
    ? enriched.filter((rule) => rule.counterpartyId === options.counterpartyId)
    : enriched

  return {
    rules: filtered,
    takenDomains: enriched.map((rule) => ({
      domain: rule.domain,
      counterpartyId: rule.counterpartyId,
      counterpartyName: rule.counterpartyName,
    })),
  }
}

export async function addDomainAutolinkRule(
  db: PrismaClient,
  actor: Actor,
  input: { domain: string; counterpartyId: string; excludeUkStaff?: boolean },
  meta: AuditMeta = {},
  ownDomainsList?: readonly string[],
): Promise<DomainAutolinkRuleView> {
  const own = ownDomainsList ?? resolveOwnDomains()
  const checked = validateAutolinkDomain(input.domain, { ownDomains: own })
  if (!checked.ok) {
    throw new ApiError(400, "VALIDATION_ERROR", checked.message)
  }
  const counterpartyId = input.counterpartyId.trim()
  if (!counterpartyId) {
    throw new ApiError(400, "VALIDATION_ERROR", "Выберите контрагента.")
  }

  return db.$transaction(async (tx) => {
    const cpMap = await assertCounterpartiesExist(tx, [counterpartyId])
    const targetCp = cpMap.get(counterpartyId)
    const before = await readDomainAutolinkSetting(tx, own)

    const existing = before.rules.find((rule) => rule.domain === checked.domain)
    if (existing) {
      if (existing.counterpartyId === counterpartyId) {
        throw new ApiError(409, "DOMAIN_ALREADY_BOUND", `Домен «${checked.domain}» уже добавлен для этого контрагента.`)
      }
      const otherCp =
        tx.counterparty && typeof tx.counterparty.findUnique === "function"
          ? await tx.counterparty.findUnique({ where: { id: existing.counterpartyId }, select: { name: true } })
          : null
      const ownerLabel = otherCp?.name ? ` «${otherCp.name}»` : ""
      throw new ApiError(
        409,
        "DOMAIN_ALREADY_BOUND",
        `Домен «${checked.domain}» уже привязан к другому контрагенту${ownerLabel}. Сначала удалите прежнюю привязку.`,
      )
    }

    if (before.rules.length >= MAX_DOMAIN_AUTOLINK_RULES) {
      throw new ApiError(400, "VALIDATION_ERROR", `Превышен лимит правил автопривязки (максимум ${MAX_DOMAIN_AUTOLINK_RULES}).`)
    }

    const createdRule: MailDomainAutolinkRule = {
      domain: checked.domain,
      counterpartyId,
      excludeUkStaff: input.excludeUkStaff !== false,
    }
    const next: StoredMailDomainAutolinkRules = {
      rules: [...before.rules, createdRule],
    }

    await tx.siteSetting.upsert({
      where: { key: MAIL_DOMAIN_AUTOLINK_SETTING_KEY },
      create: {
        key: MAIL_DOMAIN_AUTOLINK_SETTING_KEY,
        value: next as unknown as Prisma.InputJsonValue,
        updatedById: actor.id,
      },
      update: {
        value: next as unknown as Prisma.InputJsonValue,
        updatedById: actor.id,
      },
    })

    await audit(
      {
        actorId: actor.id,
        action: "siteSetting.update",
        entity: "SiteSetting",
        entityId: MAIL_DOMAIN_AUTOLINK_SETTING_KEY,
        before,
        after: next,
        reason: `Добавлено правило автопривязки домена @${createdRule.domain}`,
        meta,
      },
      tx,
    )

    return {
      ...createdRule,
      counterpartyName: targetCp?.name ?? "",
      counterpartyInn: targetCp?.inn ?? null,
      counterpartyArchived: targetCp?.isArchived ?? false,
    }
  })
}

export async function updateDomainAutolinkRule(
  db: PrismaClient,
  actor: Actor,
  input: { domain: string; counterpartyId?: string; excludeUkStaff: boolean },
  meta: AuditMeta = {},
  ownDomainsList?: readonly string[],
): Promise<DomainAutolinkRuleView> {
  const own = ownDomainsList ?? resolveOwnDomains()
  const checked = validateAutolinkDomain(input.domain, { ownDomains: own })
  if (!checked.ok) {
    throw new ApiError(400, "VALIDATION_ERROR", checked.message)
  }

  return db.$transaction(async (tx) => {
    const before = await readDomainAutolinkSetting(tx, own)
    const index = before.rules.findIndex((rule) => rule.domain === checked.domain)
    if (index === -1) {
      throw new ApiError(404, "NOT_FOUND", `Правило для домена «${checked.domain}» не найдено.`)
    }
    const current = before.rules[index]!
    if (input.counterpartyId && current.counterpartyId !== input.counterpartyId) {
      throw new ApiError(404, "NOT_FOUND", `Правило для домена «${checked.domain}» не относится к этому контрагенту.`)
    }

    const updatedRule: MailDomainAutolinkRule = {
      ...current,
      excludeUkStaff: input.excludeUkStaff,
    }
    const next: StoredMailDomainAutolinkRules = {
      rules: before.rules.map((rule, idx) => (idx === index ? updatedRule : rule)),
    }

    await tx.siteSetting.upsert({
      where: { key: MAIL_DOMAIN_AUTOLINK_SETTING_KEY },
      create: {
        key: MAIL_DOMAIN_AUTOLINK_SETTING_KEY,
        value: next as unknown as Prisma.InputJsonValue,
        updatedById: actor.id,
      },
      update: {
        value: next as unknown as Prisma.InputJsonValue,
        updatedById: actor.id,
      },
    })

    await audit(
      {
        actorId: actor.id,
        action: "siteSetting.update",
        entity: "SiteSetting",
        entityId: MAIL_DOMAIN_AUTOLINK_SETTING_KEY,
        before,
        after: next,
        reason: `Обновлено правило автопривязки домена @${updatedRule.domain}`,
        meta,
      },
      tx,
    )

    const cp =
      tx.counterparty && typeof tx.counterparty.findUnique === "function"
        ? await tx.counterparty.findUnique({
            where: { id: updatedRule.counterpartyId },
            select: { name: true, inn: true, isArchived: true },
          })
        : null

    return {
      ...updatedRule,
      counterpartyName: cp?.name ?? "",
      counterpartyInn: cp?.inn ?? null,
      counterpartyArchived: cp?.isArchived ?? false,
    }
  })
}

export async function removeDomainAutolinkRule(
  db: PrismaClient,
  actor: Actor,
  input: { domain: string; counterpartyId?: string },
  meta: AuditMeta = {},
  ownDomainsList?: readonly string[],
): Promise<{ ok: true; domain: string }> {
  const own = ownDomainsList ?? resolveOwnDomains()
  const cleanDomain = input.domain.trim().toLowerCase().replace(/^\*?@/, "")
  if (!cleanDomain) {
    throw new ApiError(400, "VALIDATION_ERROR", "Укажите домен для удаления.")
  }

  return db.$transaction(async (tx) => {
    const before = await readDomainAutolinkSetting(tx, own)
    const found = before.rules.find((rule) => rule.domain === cleanDomain)
    if (!found) {
      throw new ApiError(404, "NOT_FOUND", `Правило для домена «${cleanDomain}» не найдено.`)
    }
    if (input.counterpartyId && found.counterpartyId !== input.counterpartyId) {
      throw new ApiError(404, "NOT_FOUND", `Правило для домена «${cleanDomain}» не относится к этому контрагенту.`)
    }

    const next: StoredMailDomainAutolinkRules = {
      rules: before.rules.filter((rule) => rule.domain !== cleanDomain),
    }

    await tx.siteSetting.upsert({
      where: { key: MAIL_DOMAIN_AUTOLINK_SETTING_KEY },
      create: {
        key: MAIL_DOMAIN_AUTOLINK_SETTING_KEY,
        value: next as unknown as Prisma.InputJsonValue,
        updatedById: actor.id,
      },
      update: {
        value: next as unknown as Prisma.InputJsonValue,
        updatedById: actor.id,
      },
    })

    await audit(
      {
        actorId: actor.id,
        action: "siteSetting.update",
        entity: "SiteSetting",
        entityId: MAIL_DOMAIN_AUTOLINK_SETTING_KEY,
        before,
        after: next,
        reason: `Удалено правило автопривязки домена @${cleanDomain}`,
        meta,
      },
      tx,
    )

    return { ok: true, domain: cleanDomain }
  })
}
