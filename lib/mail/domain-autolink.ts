/**
 * Правила автопривязки входящих писем (INBOUND) к контрагентам по домену отправителя.
 *
 * Ключевые инварианты:
 * - Проверяется строго домен отправителя (`fromAddress`), никогда — получатели (`To`/`Cc`),
 *   чтобы письма вроде `konikon@rarus.ru → uk_zayavka@eag.su` не привязывались к АО «Электроагрегат».
 * - Служебные ящики УК из `mail.mailbox_tags` (в т. ч. `uk_zayavka@eag.su`), технические адреса
 *   коннектора (`connector-archive@uketro.ru`) и собственные домены УК (`uketro.ru`) никогда не
 *   участвуют в автопривязке к контрагенту.
 * - Публичные почтовые домены (`mail.ru`, `yandex.ru`, `gmail.com`, `bk.ru`, `inbox.ru`, `list.ru`,
 *   `rambler.ru` и др.) запрещены для правил автопривязки.
 * - При включённом флаге `excludeUkStaff` (по умолчанию true) адреса активных сотрудников УК
 *   (`User.email` с ролью персонала УК) исключаются, чтобы не ломать внутреннюю переписку.
 * - Автопривязка создаёт только `MailLink` и НИКОГДА не публикует письмо в кабинет арендатора.
 */
import { z } from "zod"
import {
  DEFAULT_MAILBOX_TAGS,
  findMailboxTagByAddress,
  isExcludedTechnicalMailbox,
  normalizeMailAddress,
  type MailDirectionKind,
  type MailboxTagConfig,
} from "./service-mailboxes"

export const MAIL_DOMAIN_AUTOLINK_SETTING_KEY = "mail.domain_autolink_rules"

export const MAX_DOMAIN_AUTOLINK_RULES = 200

/**
 * Популярные публичные и бесплатные почтовые домены.
 * Используются и в защите публикаций (`publish-guard.ts`), и для запрета
 * автопривязки целого публичного домена к одному контрагенту.
 */
export const PUBLIC_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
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

export type MailDomainAutolinkRule = {
  /** Нормализованный домен отправителя в нижнем регистре, например `eag.su`. */
  domain: string
  /** Идентификатор контрагента (`Counterparty.id`). */
  counterpartyId: string
  /** Исключать адреса активных сотрудников УК (`User.email`), по умолчанию `true`. */
  excludeUkStaff: boolean
}

export type StoredMailDomainAutolinkRules = {
  rules: MailDomainAutolinkRule[]
}

export type DomainAutolinkRejectReason =
  | "not_inbound"
  | "invalid_from"
  | "technical_mailbox"
  | "service_mailbox"
  | "own_domain"
  | "public_domain"
  | "no_rule"
  | "uk_staff"

export type DomainAutolinkDecision =
  | { matched: true; rule: MailDomainAutolinkRule; domain: string; fromAddress: string }
  | { matched: false; reason: DomainAutolinkRejectReason }

const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const DOMAIN_TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/

/**
 * Нормализует домен автопривязки (`eag.su`, `@eag.su`, `*@eag.su` → `eag.su`).
 * Если передан полный email с именем ящика (`user@eag.su`) или некорректная строка, возвращает `null`.
 */
export function normalizeAutolinkDomain(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null
  let value = raw.trim().toLowerCase()
  if (!value) return null

  // Разрешаем удобный ввод «*@eag.su» или «@eag.su», но отклоняем полный адрес «user@eag.su».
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

/** Извлекает нормализованный домен из email-адреса. */
export function extractEmailDomain(address: string | null | undefined): string | null {
  const clean = normalizeMailAddress(address)
  if (!clean) return null
  const at = clean.lastIndexOf("@")
  if (at <= 0 || at === clean.length - 1) return null
  return clean.slice(at + 1)
}

/** Является ли домен публичным почтовым сервисом (включая поддомены, напр. `smtp.mail.ru`). */
export function isPublicEmailDomain(domain: string | null | undefined): boolean {
  const clean = normalizeAutolinkDomain(domain)
  if (!clean) return false
  if (PUBLIC_EMAIL_DOMAINS.has(clean)) return true
  for (const pub of PUBLIC_EMAIL_DOMAINS) {
    if (clean.endsWith(`.${pub}`)) return true
  }
  return false
}

/** Принадлежит ли домен собственным доменам УК (`MAIL_OWN_DOMAINS`, напр. `uketro.ru`). */
export function isOwnMailDomain(domain: string | null | undefined, ownDomainsList: readonly string[]): boolean {
  const clean = normalizeAutolinkDomain(domain)
  if (!clean) return false
  return ownDomainsList.some((rawOwn) => {
    const own = rawOwn.trim().toLowerCase()
    return Boolean(own) && (clean === own || clean.endsWith(`.${own}`))
  })
}

export function resolveOwnDomains(env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env): string[] {
  return (env.MAIL_OWN_DOMAINS ?? "uketro.ru")
    .split(",")
    .map((domain) => domain.trim().toLowerCase())
    .filter(Boolean)
}

export type DomainValidationResult = { ok: true; domain: string } | { ok: false; message: string }

/** Проверяет домен для правила автопривязки и возвращает понятную ошибку на русском. */
export function validateAutolinkDomain(
  raw: string,
  options: { ownDomains?: readonly string[] } = {},
): DomainValidationResult {
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed) {
    return { ok: false, message: "Укажите почтовый домен, например eag.su." }
  }
  if (trimmed.includes("@") && !trimmed.startsWith("@") && !trimmed.startsWith("*@")) {
    return { ok: false, message: "Укажите только домен без имени ящика, например eag.su." }
  }
  const normalized = normalizeAutolinkDomain(trimmed)
  if (!normalized) {
    return { ok: false, message: "Некорректный формат домена. Укажите домен вида eag.su." }
  }
  if (isPublicEmailDomain(normalized)) {
    return {
      ok: false,
      message: `Публичный почтовый домен «${normalized}» нельзя использовать для автопривязки.`,
    }
  }
  const own = options.ownDomains ?? resolveOwnDomains()
  if (isOwnMailDomain(normalized, own)) {
    return {
      ok: false,
      message: `Собственный домен УК «${normalized}» нельзя привязывать к контрагенту.`,
    }
  }
  return { ok: true, domain: normalized }
}

export function createMailDomainAutolinkSettingSchema(ownDomainsList?: readonly string[]) {
  const own = ownDomainsList ?? resolveOwnDomains()
  const ruleSchema = z
    .object({
      domain: z
        .string()
        .trim()
        .min(1, "Укажите домен отправителя.")
        .max(253, "Домен не длиннее 253 символов."),
      counterpartyId: z
        .string()
        .trim()
        .min(1, "Выберите контрагента.")
        .max(64, "Некорректный идентификатор контрагента."),
      excludeUkStaff: z.boolean().optional().default(true),
    })
    .strict()

  return z
    .object({
      rules: z
        .array(ruleSchema)
        .max(MAX_DOMAIN_AUTOLINK_RULES, `Не больше ${MAX_DOMAIN_AUTOLINK_RULES} правил автопривязки.`),
    })
    .strict()
    .superRefine((data, ctx) => {
      const seenDomains = new Map<string, string>()

      data.rules.forEach((rule, index) => {
        const checked = validateAutolinkDomain(rule.domain, { ownDomains: own })
        if (!checked.ok) {
          ctx.addIssue({
            code: "custom",
            path: ["rules", index, "domain"],
            message: checked.message,
          })
          return
        }
        const existingOwner = seenDomains.get(checked.domain)
        if (existingOwner) {
          ctx.addIssue({
            code: "custom",
            path: ["rules", index, "domain"],
            message:
              existingOwner === rule.counterpartyId
                ? `Домен «${checked.domain}» уже добавлен в список правил.`
                : `Домен «${checked.domain}» уже привязан к другому контрагенту.`,
          })
          return
        }
        seenDomains.set(checked.domain, rule.counterpartyId)
      })
    })
}

export const mailDomainAutolinkSettingSchema = createMailDomainAutolinkSettingSchema()

export function normalizeDomainAutolinkRules(
  items: ReadonlyArray<{ domain: string; counterpartyId: string; excludeUkStaff?: boolean }>,
  ownDomainsList?: readonly string[],
): MailDomainAutolinkRule[] {
  const own = ownDomainsList ?? resolveOwnDomains()
  const seen = new Set<string>()
  const result: MailDomainAutolinkRule[] = []

  for (const item of items) {
    const checked = validateAutolinkDomain(item.domain, { ownDomains: own })
    if (!checked.ok) continue
    const counterpartyId = item.counterpartyId.trim()
    if (!counterpartyId || seen.has(checked.domain)) continue
    seen.add(checked.domain)
    result.push({
      domain: checked.domain,
      counterpartyId,
      excludeUkStaff: item.excludeUkStaff !== false,
    })
  }
  return result
}

/**
 * Безопасный разбор значения из `SiteSetting["mail.domain_autolink_rules"]`.
 * Поддерживает и основной формат `{ rules: [...] }`, и компактный массив `[...]`.
 */
export function parseMailDomainAutolinkSetting(
  value: unknown,
  ownDomainsList?: readonly string[],
): StoredMailDomainAutolinkRules {
  const rawList = Array.isArray(value)
    ? value
    : value && typeof value === "object" && Array.isArray((value as { rules?: unknown }).rules)
      ? (value as { rules: unknown[] }).rules
      : null

  if (!rawList) return { rules: [] }

  const candidates: Array<{ domain: string; counterpartyId: string; excludeUkStaff?: boolean }> = []
  for (const entry of rawList) {
    if (!entry || typeof entry !== "object") continue
    const obj = entry as Record<string, unknown>
    if (typeof obj.domain !== "string" || typeof obj.counterpartyId !== "string") continue
    candidates.push({
      domain: obj.domain,
      counterpartyId: obj.counterpartyId,
      excludeUkStaff: typeof obj.excludeUkStaff === "boolean" ? obj.excludeUkStaff : true,
    })
  }
  return { rules: normalizeDomainAutolinkRules(candidates, ownDomainsList) }
}

/**
 * Оценивает, должно ли входящее письмо автоматически привязаться к контрагенту по домену отправителя.
 * Проверяется ТОЛЬКО `fromAddress` и ТОЛЬКО при `direction === "INBOUND"`.
 */
export function evaluateDomainAutolink(input: {
  direction: MailDirectionKind | null | undefined
  fromAddress: string | null | undefined
  rules: readonly MailDomainAutolinkRule[]
  ownDomains: readonly string[]
  mailboxTags?: readonly MailboxTagConfig[]
  ukStaffEmails?: ReadonlySet<string>
}): DomainAutolinkDecision {
  if (input.direction !== "INBOUND") {
    return { matched: false, reason: "not_inbound" }
  }

  const from = normalizeMailAddress(input.fromAddress)
  if (!from) {
    return { matched: false, reason: "invalid_from" }
  }

  if (isExcludedTechnicalMailbox(from)) {
    return { matched: false, reason: "technical_mailbox" }
  }

  const tags = input.mailboxTags ?? DEFAULT_MAILBOX_TAGS
  if (findMailboxTagByAddress(from, tags) !== null) {
    return { matched: false, reason: "service_mailbox" }
  }

  const domain = extractEmailDomain(from)
  if (!domain) {
    return { matched: false, reason: "invalid_from" }
  }

  if (isOwnMailDomain(domain, input.ownDomains)) {
    return { matched: false, reason: "own_domain" }
  }

  if (isPublicEmailDomain(domain)) {
    return { matched: false, reason: "public_domain" }
  }

  const rule = input.rules.find((item) => item.domain === domain)
  if (!rule) {
    return { matched: false, reason: "no_rule" }
  }

  if (rule.excludeUkStaff && input.ukStaffEmails?.has(from)) {
    return { matched: false, reason: "uk_staff" }
  }

  return { matched: true, rule, domain, fromAddress: from }
}
