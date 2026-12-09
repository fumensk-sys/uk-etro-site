/**
 * Настройки SMTP-канала Заказчика (ТЗ 3.3.6, п. 1.4 ДС).
 *
 * Реквизиты задаются только переменными окружения в закрытом EnvironmentFile
 * (docs/SMTP-ACTIVATION.md). Отправитель один — `SMTP_FROM`: вызывающий код не
 * может подменить адрес «От». Ограничения отправки действуют на все слоты
 * сразу, потому что считаются по журналу в БД.
 */
type Env = NodeJS.ProcessEnv | Record<string, string | undefined>

export type SmtpConfig = {
  host: string
  port: number
  secure: boolean
  user: string | null
  password: string | null
  /** Разрешённый отправитель, например `УК ЭТРО <noreply@uketro.ru>`. */
  from: string
  /** Адрес отправителя без отображаемого имени (envelope sender). */
  fromAddress: string
  replyTo: string | null
  timeoutMs: number
}

export type OutboxLimits = {
  perMinute: number
  perHour: number
  batchSize: number
  maxAttempts: number
  /** Для стендов: отправлять только этим адресам или доменам (пусто — всем). */
  allowedRecipients: string[]
}

export const DEFAULT_LIMITS: OutboxLimits = {
  perMinute: 20,
  perHour: 300,
  batchSize: 10,
  maxAttempts: 8,
  allowedRecipients: [],
}

const EMAIL = /^[^\s@<>()",;:\\]+@[^\s@<>()",;:\\]+\.[^\s@<>()",;:\\]+$/

export function isValidEmailAddress(value: string): boolean {
  return value.length <= 254 && EMAIL.test(value)
}

/** `Имя <addr@host>` или `addr@host` → `addr@host`; иначе null. */
export function extractAddress(value: string): string | null {
  const trimmed = value.trim()
  const angle = /<([^<>]+)>\s*$/.exec(trimmed)
  const address = (angle ? angle[1] : trimmed).trim()
  return isValidEmailAddress(address) ? address.toLowerCase() : null
}

/**
 * Транспорт очереди писем (ТЗ 3.3.6):
 *  - `direct_smtp` (по умолчанию) — сервер платформы сам отправляет по SMTP_HOST/SMTP_PORT;
 *  - `connector_relay` — письма забирает LAN-шлюз (/api/connector/v1/email-outbox/*) и отправляет через
 *    Exchange/PMG внутри сети: платформа не хранит паролей AD, письма уходят с IP из SPF. SMTP_HOST не нужен,
 *    SMTP_FROM обязателен (разрешённый отправитель сверяется и на шлюзе).
 */
export type EmailTransportMode = "direct_smtp" | "connector_relay"

export function readEmailTransport(env: Env = process.env): EmailTransportMode {
  return env.EMAIL_TRANSPORT?.trim() === "connector_relay" ? "connector_relay" : "direct_smtp"
}

/** Совместимо с Этапом 1: SMTP считается настроенным при `SMTP_HOST` и `SMTP_FROM`; для relay — при `SMTP_FROM`. */
export function isSmtpConfigured(env: Env = process.env): boolean {
  if (readEmailTransport(env) === "connector_relay") return Boolean(env.SMTP_FROM?.trim())
  return Boolean(env.SMTP_HOST?.trim() && env.SMTP_FROM?.trim())
}

/** Отправитель для relay (без хоста): null — SMTP_FROM не задан. */
export function readRelaySender(env: Env = process.env): { from: string; fromAddress: string; fromName: string | null; replyTo: string | null } | null {
  const from = env.SMTP_FROM?.trim()
  if (!from) return null
  const fromAddress = extractAddress(from)
  if (!fromAddress) throw new SmtpConfigError("SMTP_FROM_INVALID")
  const name = /^\s*"?([^"<]+?)"?\s*<[^<>]+>\s*$/.exec(from)?.[1]?.trim() ?? null
  const replyTo = env.SMTP_REPLY_TO?.trim() ? extractAddress(env.SMTP_REPLY_TO) : null
  return { from, fromAddress, fromName: name && !/[\r\n<>"]/.test(name) ? name : null, replyTo }
}

function positiveInt(value: string | undefined, fallback: number, max: number): number {
  if (!value?.trim()) return fallback
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 1) return fallback
  return Math.min(parsed, max)
}

export class SmtpConfigError extends Error {
  constructor(public readonly code: "SMTP_FROM_INVALID" | "SMTP_PORT_INVALID") {
    super(code)
    this.name = "SmtpConfigError"
  }
}

/** null — SMTP не настроен (письма помечаются «пропущено»). */
export function readSmtpConfig(env: Env = process.env): SmtpConfig | null {
  if (readEmailTransport(env) === "connector_relay" || !isSmtpConfigured(env)) return null
  const from = env.SMTP_FROM!.trim()
  const fromAddress = extractAddress(from)
  if (!fromAddress) throw new SmtpConfigError("SMTP_FROM_INVALID")
  const portRaw = env.SMTP_PORT?.trim()
  const port = portRaw ? Number(portRaw) : 587
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new SmtpConfigError("SMTP_PORT_INVALID")
  const replyTo = env.SMTP_REPLY_TO?.trim() ? extractAddress(env.SMTP_REPLY_TO) : null
  return {
    host: env.SMTP_HOST!.trim(),
    port,
    secure: env.SMTP_SECURE === "true",
    user: env.SMTP_USER?.trim() || null,
    // SMTP_PASS — имя Этапа 1 (docs/SMTP-ACTIVATION.md); SMTP_PASSWORD — синоним из lib/env.ts.
    password: env.SMTP_PASS ?? env.SMTP_PASSWORD ?? null,
    from,
    fromAddress,
    replyTo,
    timeoutMs: positiveInt(env.SMTP_TIMEOUT_MS, 15_000, 120_000),
  }
}

export function readOutboxLimits(env: Env = process.env): OutboxLimits {
  return {
    perMinute: positiveInt(env.SMTP_RATE_PER_MINUTE, DEFAULT_LIMITS.perMinute, 10_000),
    perHour: positiveInt(env.SMTP_RATE_PER_HOUR, DEFAULT_LIMITS.perHour, 100_000),
    batchSize: positiveInt(env.SMTP_BATCH_SIZE, DEFAULT_LIMITS.batchSize, 200),
    maxAttempts: positiveInt(env.SMTP_MAX_ATTEMPTS, DEFAULT_LIMITS.maxAttempts, 20),
    allowedRecipients: (env.SMTP_ALLOWED_RECIPIENTS ?? "")
      .split(/[,;\s]+/)
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  }
}

/** `qa@uketro.ru` — точный адрес, `uketro.ru` или `@uketro.ru` — весь домен. */
export function isRecipientAllowed(address: string, allowed: readonly string[]): boolean {
  if (allowed.length === 0) return true
  const normalized = address.trim().toLowerCase()
  const domain = normalized.split("@")[1] ?? ""
  return allowed.some((rule) => {
    if (rule.includes("@") && !rule.startsWith("@")) return rule === normalized
    return rule.replace(/^@/, "") === domain
  })
}
