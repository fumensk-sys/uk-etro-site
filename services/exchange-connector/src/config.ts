import { readFileSync } from "node:fs"
import path from "node:path"
import { z } from "zod"

// Конфигурация службы: JSON-файл без секретов. Токен платформы и пароль EWS читаются из файлов,
// в systemd — через LoadCredential (каталог $CREDENTIALS_DIRECTORY), см. deploy/exchange-connector.service.

const key = z.string().regex(/^[a-z0-9._-]{1,64}$/)
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"])

// http допускается только для адресов на этой же машине (мок-серверы в тестах и при отладке).
const serviceUrl = z.string().url().refine((value) => {
  const url = new URL(value)
  return url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname))
}, "только https (http — только для 127.0.0.1)")

export const configSchema = z.object({
  connectorId: key,
  source: z.object({ key, kind: z.enum(["EXCHANGE_MAILBOX", "JOURNAL_DIRECTORY", "ARCHIVE_IMPORT"]).default("EXCHANGE_MAILBOX") }),
  platform: z.object({
    baseUrl: serviceUrl,
    tokenFile: z.string().min(1),
    caFile: z.string().min(1).optional(),
    timeoutMs: z.number().int().positive().default(30_000),
  }),
  ews: z.object({
    url: serviceUrl,
    username: z.string().min(1),
    passwordFile: z.string().min(1),
    mailbox: z.string().email().optional(),
    folder: z.string().default("inbox"),
    pageSize: z.number().int().min(1).max(512).default(100),
    caFile: z.string().min(1).optional(),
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
  retry: z.object({
    baseSeconds: z.number().positive().default(30),
    maxSeconds: z.number().positive().default(3600),
  }).default({}),
}).strict()

export type ConnectorConfig = z.infer<typeof configSchema>

export function loadConfig(file: string): ConnectorConfig {
  const raw = JSON.parse(readFileSync(file, "utf8")) as unknown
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
