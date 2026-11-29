import { readFileSync } from "node:fs"
import path from "node:path"
import { z } from "zod"

// Конфигурация службы: JSON-файл без секретов. Пароли, токен и HMAC-ключ читаются из файлов,
// в systemd — через LoadCredential (каталог $CREDENTIALS_DIRECTORY), см. deploy/exchange-connector.service.
// Закрепления сертификатов можно переопределить переменными окружения (EXCHANGE_TLS_PIN_SHA256,
// PLATFORM_TLS_PIN_SHA256) — значения не секретные, но удобны для ротации без правки файла.

const key = z.string().regex(/^[a-z0-9._-]{1,64}$/)
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"])
const fingerprint = z.string().regex(/^([0-9a-fA-F]{2}:?){31}[0-9a-fA-F]{2}$/, "SHA-256 отпечаток: 64 hex-символа")
const hostName = z.string().regex(/^[a-zA-Z0-9.-]{1,253}$/)

// http допускается только для адресов на этой же машине (мок-серверы в тестах и при отладке).
const serviceUrl = z.string().url().refine((value) => {
  const url = new URL(value)
  return url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname))
}, "только https (http — только для 127.0.0.1)")

const smtpRoute = z
  .object({
    name: key,
    host: hostName,
    port: z.number().int().min(1).max(65535),
    /** required — только STARTTLS (Exchange 587); none — без TLS (PMG во внутренней сети, порт 26). */
    starttls: z.enum(["required", "none"]),
    auth: z.discriminatedUnion("mode", [
      z.object({ mode: z.literal("none") }),
      z.object({ mode: z.literal("ntlm"), username: z.string().min(1), domain: z.string().default(""), passwordFile: z.string().min(1) }),
    ]),
    caFile: z.string().min(1).optional(),
    tlsPinSha256: z.array(fingerprint).default([]),
    servername: hostName.optional(),
    timeoutMs: z.number().int().positive().default(30_000),
  })
  .strict()

export const configSchema = z.object({
  connectorId: key,
  source: z.object({ key, kind: z.enum(["EXCHANGE_MAILBOX", "JOURNAL_DIRECTORY", "ARCHIVE_IMPORT"]).default("EXCHANGE_MAILBOX") }),
  platform: z.object({
    baseUrl: serviceUrl,
    tokenFile: z.string().min(1),
    /** Секрет HMAC-SHA256 (≥ 32 байт, base64 или hex) — тот же, что в CONNECTOR_HMAC_KEYS платформы. */
    hmacKeyFile: z.string().min(1).optional(),
    /** Идентификатор ключа на платформе (X-Connector-Id); по умолчанию connectorId. */
    hmacKeyId: key.optional(),
    caFile: z.string().min(1).optional(),
    tlsPinSha256: z.array(fingerprint).default([]),
    timeoutMs: z.number().int().positive().default(30_000),
  }),
  ews: z.object({
    url: serviceUrl,
    authMode: z.enum(["ntlm", "basic"]).default("ntlm"),
    /** «UK\\svc-connector» или username + domain. */
    username: z.string().min(1),
    domain: z.string().optional(),
    passwordFile: z.string().min(1),
    mailbox: z.string().email().optional(),
    folder: z.string().default("inbox"),
    pageSize: z.number().int().min(1).max(512).default(100),
    caFile: z.string().min(1).optional(),
    tlsPinSha256: z.array(fingerprint).default([]),
    servername: hostName.optional(),
    timeoutMs: z.number().int().positive().default(60_000),
  }),
  pollSeconds: z.number().int().min(5).default(60),
  heartbeatSeconds: z.number().int().min(10).default(60),
  internalDomains: z.array(z.string().min(1)).default([]),
  excludedAddresses: z.array(z.string().min(3)).default([]),
  queue: z.object({ path: z.string().min(1) }),
  quarantineDir: z.string().min(1),
  scan: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("none") }),
    z.object({ mode: z.literal("command"), engine: z.string().min(1), command: z.array(z.string().min(1)).min(1), timeoutMs: z.number().int().positive().default(120_000) }),
  ]),
  maxAttachmentBytes: z.number().int().positive().default(45 * 1024 * 1024),
  html: z
    .object({
      /** Внешние картинки и ресурсы вырезаются всегда; cid:-картинки вложений — по флагу. */
      allowCidImages: z.boolean().default(true),
    })
    .default({}),
  /** Отправка писем платформы через LAN (EMAIL_TRANSPORT=connector_relay на платформе). */
  relay: z
    .object({
      enabled: z.boolean().default(false),
      pollSeconds: z.number().int().min(5).max(600).default(20),
      batchSize: z.number().int().min(1).max(50).default(10),
      /** Разрешённые адреса «От» (envelope и заголовок); письмо с другим отправителем не отправляется. */
      allowedSenders: z.array(z.string().email()).min(1),
      /** Разрешённые домены/адреса получателей; пусто — любые. */
      allowedRecipients: z.array(z.string().min(3)).default([]),
      maxRecipients: z.number().int().min(1).max(50).default(5),
      maxMessageBytes: z.number().int().positive().max(50 * 1024 * 1024).default(2 * 1024 * 1024),
      ratePerMinute: z.number().int().min(1).max(600).default(30),
      /** Маршруты по приоритету: первый — Exchange 587 (STARTTLS + NTLM), следующие — резерв (PMG 26). */
      routes: z.array(smtpRoute).min(1).max(4),
    })
    .strict()
    .optional(),
  retry: z.object({
    baseSeconds: z.number().positive().default(30),
    maxSeconds: z.number().positive().default(3600),
  }).default({}),
}).strict()

export type ConnectorConfig = z.infer<typeof configSchema>
export type SmtpRouteConfig = z.infer<typeof smtpRoute>

function pinsFromEnv(value: string | undefined): string[] | null {
  if (!value?.trim()) return null
  return value.split(/[,;\s]+/).map((item) => item.trim()).filter(Boolean)
}

export function loadConfig(file: string, env: NodeJS.ProcessEnv = process.env): ConnectorConfig {
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, Record<string, unknown>>
  const exchangePins = pinsFromEnv(env.EXCHANGE_TLS_PIN_SHA256)
  const platformPins = pinsFromEnv(env.PLATFORM_TLS_PIN_SHA256)
  if (exchangePins && raw.ews) raw.ews.tlsPinSha256 = exchangePins
  if (platformPins && raw.platform) raw.platform.tlsPinSha256 = platformPins
  const relay = raw.relay as { routes?: Array<Record<string, unknown>> } | undefined
  if (exchangePins && relay?.routes) {
    for (const route of relay.routes) if (route.starttls === "required" && !route.tlsPinSha256) route.tlsPinSha256 = exchangePins
  }
  return configSchema.parse(raw)
}

// ${CREDENTIALS_DIRECTORY}/name → каталог учётных данных systemd.
export function resolveSecretPath(value: string, env: NodeJS.ProcessEnv = process.env): string {
  return value.replace("${CREDENTIALS_DIRECTORY}", env.CREDENTIALS_DIRECTORY ?? "")
}

export function readSecret(value: string, env: NodeJS.ProcessEnv = process.env): string {
  const file = resolveSecretPath(value, env)
  if (!path.isAbsolute(file)) throw new Error(`Путь к секрету должен быть абсолютным: ${value}`)
  const secret = readFileSync(file, "utf8").trim()
  if (!secret) throw new Error(`Пустой файл секрета: ${value}`)
  return secret
}
