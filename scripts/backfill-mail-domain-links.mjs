#!/usr/bin/env node
/**
 * Идемпотентный CLI-допрогон автопривязки уже полученных входящих писем (`INBOUND`)
 * к контрагенту по домену отправителя (`fromAddress`).
 *
 * Гарантии безопасности:
 * - По умолчанию работает в режиме `--dry-run` (ничего не меняет в БД).
 * - Запись выполняется ТОЛЬКО с `--apply --confirm <имя_базы>`, где `<имя_базы>` совпадает с `DATABASE_URL`.
 * - Проверяет строго домен отправителя (`fromAddress`), никогда — получателей (`To`/`Cc`).
 * - Исключает публичные домены (`mail.ru`, `yandex.ru`, `gmail.com`, `bk.ru`, `inbox.ru`, `list.ru`, `rambler.ru` и др.),
 *   собственные домены УК (`MAIL_OWN_DOMAINS`), технические адреса (`connector-archive@uketro.ru`),
 *   алиасы служебных ящиков УК (`mail.mailbox_tags`, включая `uk_zayavka@eag.su`) и активных сотрудников УК
 *   (`User.email` с ролью персонала УК, если не передан `--include-uk-staff`).
 * - Не перезаписывает существующие ручные/автоматические связи и не трогает `DISMISSED`/`AMBIGUOUS`/`MATCHED`.
 * - Создаёт только `MailLink` (`method: "AUTO"`) и переводит статус в `MATCHED`; НИКОГДА не создаёт `MailTenantPublication`.
 *
 * Использование:
 *   node scripts/backfill-mail-domain-links.mjs --domain eag.su --counterparty-id <id>
 *   node scripts/backfill-mail-domain-links.mjs --domain eag.su --counterparty-id <id> --apply --confirm <dbName>
 */

import path from "node:path"
import { fileURLToPath } from "node:url"
import { PrismaClient } from "@prisma/client"

export const PUBLIC_EMAIL_DOMAINS = new Set([
  "mail.ru",
  "bk.ru",
  "inbox.ru",
  "list.ru",
  "internet.ru",
  "xmail.ru",
  "vk.com",
  "yandex.ru",
  "ya.ru",
  "yandex.com",
  "yandex.by",
  "yandex.kz",
  "narod.ru",
  "gmail.com",
  "googlemail.com",
  "rambler.ru",
  "lenta.ru",
  "autorambler.ru",
  "myrambler.ru",
  "ro.ru",
  "icloud.com",
  "me.com",
  "mac.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "proton.me",
  "protonmail.com",
  "aol.com",
  "gmx.com",
  "zoho.com",
  "ngs.ru",
  "sibmail.com",
  "pochta.ru",
])

export const EXCLUDED_TECHNICAL_MAILBOXES = new Set([
  "connector-archive@uketro.ru",
  "connector-copy@uketro.ru",
])

export const DEFAULT_SERVICE_MAILBOX_ALIASES = new Set([
  "arenda@uketro.ru",
  "uk_zayavka@uketro.ru",
  "uk_zayavka@eag.su",
  "51@uketro.ru",
  "info@uketro.ru",
  "noreply@uketro.ru",
])

const STAFF_ROLES = ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"]
const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const DOMAIN_TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/

export function normalizeDomain(raw) {
  if (typeof raw !== "string") return null
  let value = raw.trim().toLowerCase()
  if (!value) return null
  if (value.startsWith("*@")) value = value.slice(2).trim()
  else if (value.startsWith("@")) value = value.slice(1).trim()
  if (!value || value.length > 253) return null
  if (value.includes("@") || value.includes("/") || value.includes(":") || /\s/.test(value)) return null
  if (value.startsWith(".") || value.endsWith(".") || value.includes("..")) return null
  const labels = value.split(".")
  if (labels.length < 2) return null
  for (const label of labels) {
    if (!DOMAIN_LABEL_RE.test(label)) return null
  }
  const tld = labels[labels.length - 1]
  if (!tld || !DOMAIN_TLD_RE.test(tld)) return null
  return value
}

export function isPublicEmailDomain(domain) {
  const clean = normalizeDomain(domain)
  if (!clean) return false
  if (PUBLIC_EMAIL_DOMAINS.has(clean)) return true
  for (const pub of PUBLIC_EMAIL_DOMAINS) {
    if (clean.endsWith(`.${pub}`)) return true
  }
  return false
}

export function resolveOwnDomains(env = process.env) {
  return String(env.MAIL_OWN_DOMAINS ?? "uketro.ru")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
}

export function isOwnDomain(domain, ownDomains) {
  const clean = normalizeDomain(domain)
  if (!clean) return false
  return ownDomains.some((own) => own && (clean === own || clean.endsWith(`.${own}`)))
}

export function normalizeEmail(raw) {
  if (typeof raw !== "string") return null
  const clean = raw.trim().toLowerCase()
  const at = clean.lastIndexOf("@")
  if (at <= 0 || at === clean.length - 1) return null
  return clean
}

export function parseCliArgs(argv) {
  const args = {
    domain: null,
    counterpartyId: null,
    excludeUkStaff: true,
    apply: false,
    confirm: null,
    help: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === "--domain") args.domain = argv[++i] ?? null
    else if (token === "--counterparty-id") args.counterpartyId = argv[++i] ?? null
    else if (token === "--include-uk-staff") args.excludeUkStaff = false
    else if (token === "--exclude-uk-staff") args.excludeUkStaff = true
    else if (token === "--apply") args.apply = true
    else if (token === "--dry-run") args.apply = false
    else if (token === "--confirm") args.confirm = argv[++i] ?? null
    else if (token === "--help" || token === "-h") args.help = true
    else throw new Error(`Неизвестный параметр: «${token}». Используйте --help.`)
  }
  return args
}

function databaseNameOf(url) {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\/+/, ""))
  } catch {
    return ""
  }
}

async function loadServiceMailboxAliases(db) {
  const aliases = new Set(DEFAULT_SERVICE_MAILBOX_ALIASES)
  if (!db?.siteSetting || typeof db.siteSetting.findUnique !== "function") return aliases
  try {
    const row = await db.siteSetting.findUnique({
      where: { key: "mail.mailbox_tags" },
      select: { value: true },
    })
    const tags = row?.value?.tags
    if (Array.isArray(tags) && tags.length > 0) {
      aliases.clear()
      for (const tag of tags) {
        if (!Array.isArray(tag?.aliases)) continue
        for (const rawAlias of tag.aliases) {
          const clean = normalizeEmail(rawAlias)
          if (clean) aliases.add(clean)
        }
      }
      if (aliases.size === 0) {
        for (const fallback of DEFAULT_SERVICE_MAILBOX_ALIASES) aliases.add(fallback)
      }
    }
  } catch {
    // Используем дефолтные алиасы служебных ящиков УК.
  }
  return aliases
}

async function loadActiveUkStaffEmails(db) {
  const emails = new Set()
  if (!db?.user || typeof db.user.findMany !== "function") return emails
  const rows = await db.user.findMany({
    where: { isActive: true, role: { in: STAFF_ROLES } },
    select: { email: true },
  })
  for (const row of rows) {
    const clean = normalizeEmail(row.email)
    if (clean) emails.add(clean)
  }
  return emails
}

/**
 * Основная функция идемпотентного допрогона для CLI и unit-тестов.
 */
export async function runBackfillMailDomainLinks(
  db,
  { domain, counterpartyId, excludeUkStaff = true, apply = false, ownDomains = resolveOwnDomains() },
) {
  const normalizedDomain = normalizeDomain(domain)
  if (!normalizedDomain) {
    throw new Error(`Некорректный домен «${domain ?? ""}». Укажите корпоративный домен вида eag.su.`)
  }
  if (isPublicEmailDomain(normalizedDomain)) {
    throw new Error(`Публичный почтовый домен «${normalizedDomain}» запрещён для автопривязки.`)
  }
  if (isOwnDomain(normalizedDomain, ownDomains)) {
    throw new Error(`Собственный домен УК «${normalizedDomain}» нельзя привязывать к контрагенту.`)
  }
  const cleanCpId = String(counterpartyId ?? "").trim()
  if (!cleanCpId) {
    throw new Error("Не указан --counterparty-id.")
  }

  const counterparty = await db.counterparty.findUnique({
    where: { id: cleanCpId },
    select: { id: true, name: true, isArchived: true },
  })
  if (!counterparty) {
    throw new Error(`Контрагент «${cleanCpId}» не найден.`)
  }
  if (counterparty.isArchived) {
    throw new Error(`Контрагент «${counterparty.name}» в архиве: автопривязка запрещена.`)
  }

  const [serviceAliases, ukStaffEmails] = await Promise.all([
    loadServiceMailboxAliases(db),
    loadActiveUkStaffEmails(db),
  ])

  const candidates = await db.mailMessage.findMany({
    where: {
      state: "COMPLETE",
      direction: "INBOUND",
      fromAddress: { endsWith: `@${normalizedDomain}`, mode: "insensitive" },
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
        select: { counterpartyId: true, staffUserId: true, departmentId: true },
      },
    },
  })

  const eligible = []
  let skippedAlreadyLinked = 0
  let skippedUkStaff = 0
  let skippedServiceMailbox = 0
  let skippedDismissed = 0
  let skippedAmbiguous = 0

  for (const msg of candidates) {
    if (msg.direction !== "INBOUND") continue
    const from = normalizeEmail(msg.fromAddress)
    if (!from) continue
    const senderDomain = from.slice(from.lastIndexOf("@") + 1)
    if (senderDomain !== normalizedDomain) continue

    if (EXCLUDED_TECHNICAL_MAILBOXES.has(from) || serviceAliases.has(from)) {
      skippedServiceMailbox += 1
      continue
    }
    if (excludeUkStaff && ukStaffEmails.has(from)) {
      skippedUkStaff += 1
      continue
    }

    const hasLink = (msg.links ?? []).some((link) => Boolean(link.counterpartyId || link.staffUserId || link.departmentId))
    if (hasLink || msg.triageStatus === "MATCHED") {
      skippedAlreadyLinked += 1
      continue
    }
    if (msg.triageStatus === "DISMISSED") {
      skippedDismissed += 1
      continue
    }
    if (msg.triageStatus === "AMBIGUOUS") {
      skippedAmbiguous += 1
      continue
    }

    eligible.push(msg)
  }

  let linkedCount = 0
  if (apply && eligible.length > 0) {
    await db.$transaction(async (tx) => {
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

      const targetIds = fresh.map((item) => item.id)
      if (targetIds.length === 0) return

      const created = await tx.mailLink.createMany({
        data: targetIds.map((messageId) => ({
          messageId,
          counterpartyId: counterparty.id,
          method: "AUTO",
        })),
        skipDuplicates: true,
      })
      linkedCount = created.count

      await tx.mailMessage.updateMany({
        where: { id: { in: targetIds }, triageStatus: { in: ["PENDING", "UNMATCHED"] } },
        data: { triageStatus: "MATCHED" },
      })

      if (linkedCount > 0 && tx.auditLog && typeof tx.auditLog.create === "function") {
        await tx.auditLog.create({
          data: {
            actorId: null,
            action: "mail.autolink.backfill",
            entity: "Counterparty",
            entityId: counterparty.id,
            after: {
              domain: normalizedDomain,
              counterpartyId: counterparty.id,
              linkedCount,
              source: "cli_backfill",
              sampleMessageIds: targetIds.slice(0, 50),
            },
            reason: `CLI-допрогон автопривязки входящих писем по домену @${normalizedDomain}`,
          },
        })
      }
    })
  }

  return {
    mode: apply ? "apply" : "dry-run",
    domain: normalizedDomain,
    counterpartyId: counterparty.id,
    counterpartyName: counterparty.name,
    excludeUkStaff,
    scannedCount: candidates.length,
    eligibleCount: eligible.length,
    linkedCount,
    skippedAlreadyLinked,
    skippedUkStaff,
    skippedServiceMailbox,
    skippedDismissed,
    skippedAmbiguous,
    sample: eligible.slice(0, 10).map((item) => ({
      id: item.id,
      subject: item.subject,
      fromAddress: item.fromAddress,
      sentAt: item.sentAt instanceof Date ? item.sentAt.toISOString() : item.sentAt ?? null,
    })),
  }
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2))
  if (args.help || (!args.domain && !args.counterpartyId)) {
    console.log(
      [
        "Идемпотентный допрогон автопривязки уже полученных входящих писем по домену отправителя.",
        "",
        "Запуск:",
        "  node scripts/backfill-mail-domain-links.mjs --domain eag.su --counterparty-id <id> [--dry-run]",
        "  node scripts/backfill-mail-domain-links.mjs --domain eag.su --counterparty-id <id> --apply --confirm <имя_базы>",
        "",
        "Опции:",
        "  --domain <domain>            Корпоративный домен отправителя (например, eag.su)",
        "  --counterparty-id <id>       Идентификатор контрагента (Counterparty.id)",
        "  --include-uk-staff           Не исключать адреса активных сотрудников УК (по умолчанию исключены)",
        "  --dry-run                    Только подсчёт без записи (по умолчанию)",
        "  --apply --confirm <dbName>   Выполнить запись при совпадении имени БД из DATABASE_URL",
      ].join("\n"),
    )
    if (!args.help) process.exitCode = 1
    return
  }

  const dbUrl = process.env.DATABASE_URL?.trim() ?? ""
  if (!dbUrl) {
    throw new Error("Не задан DATABASE_URL.")
  }
  if (args.apply) {
    const dbName = databaseNameOf(dbUrl)
    if (!dbName || dbName !== args.confirm) {
      throw new Error(
        `Имя БД («${dbName || "не задано"}») не совпадает с --confirm «${args.confirm ?? ""}». Запись отменена.`,
      )
    }
  }

  const db = new PrismaClient()
  try {
    const report = await runBackfillMailDomainLinks(db, {
      domain: args.domain,
      counterpartyId: args.counterpartyId,
      excludeUkStaff: args.excludeUkStaff,
      apply: args.apply,
    })
    console.log(JSON.stringify(report, null, 2))
  } finally {
    await db.$disconnect()
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exitCode = 1
  })
}
