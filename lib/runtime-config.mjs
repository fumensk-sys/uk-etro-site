import { isAbsolute } from "node:path"
import { validateStage2Env } from "./stage2-env.mjs"

export class RuntimeConfigError extends Error {
  constructor(code, message = code) {
    super(message)
    this.name = "RuntimeConfigError"
    this.code = code
  }
}

const FORBIDDEN_FEATURE_KEYS = [
  "UKETRO_FEATURE_LANDLORD",
  "UKETRO_FEATURE_ONE_C",
  "UKETRO_FEATURE_SBIS",
  "UKETRO_FEATURE_WEBHOOKS",
  "UKETRO_FEATURE_DRAG_AND_DROP",
  "UKETRO_FEATURE_COMPLEX_EMAIL_TEMPLATES",
  "UKETRO_FEATURE_TENANT_NOTIFICATIONS",
  "UKETRO_FEATURE_TENANT_SETTINGS",
]

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"])

function required(env, name) {
  const value = env[name]?.trim()
  if (!value) throw new RuntimeConfigError(name)
  return value
}

function absoluteDir(env, name) {
  const value = required(env, name)
  if (!isAbsolute(value)) throw new RuntimeConfigError(name)
  return value
}

export function validateRuntimeConfig(env = process.env) {
  const databaseUrl = required(env, "DATABASE_URL")
  if (!databaseUrl.startsWith("postgresql://") && !databaseUrl.startsWith("postgres://")) {
    throw new RuntimeConfigError("DATABASE_URL")
  }

  const appBaseUrl = required(env, "APP_BASE_URL")
  let url
  try {
    url = new URL(appBaseUrl)
  } catch {
    throw new RuntimeConfigError("APP_BASE_URL")
  }
  const origin = url.origin
  // Публичный адрес — только https: cookie сессии в production с Secure. Исключение — адрес
  // этой же машины (стенд e2e на production-сборке): браузеры считают его защищённым.
  const loopbackHttp = url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname)
  if (env.NODE_ENV === "production" && url.protocol !== "https:" && !loopbackHttp) {
    throw new RuntimeConfigError("APP_BASE_URL")
  }

  const hostname = required(env, "HOSTNAME")
  if (env.NODE_ENV === "production" && hostname !== "127.0.0.1") {
    throw new RuntimeConfigError("HOSTNAME")
  }

  const portRaw = required(env, "PORT")
  const port = Number(portRaw)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RuntimeConfigError("PORT")
  }

  const trust = env.UKETRO_TRUST_PROXY
  if (trust !== undefined && trust !== "" && trust !== "true" && trust !== "false") {
    throw new RuntimeConfigError("UKETRO_TRUST_PROXY")
  }

  const releaseId = required(env, "RELEASE_ID")

  for (const key of FORBIDDEN_FEATURE_KEYS) {
    if (env[key] === "true") throw new RuntimeConfigError(key)
  }

  // Переменные Этапа 2: формат и согласованность (lib/stage2-env.mjs).
  validateStage2Env(env)

  return {
    databaseUrl,
    appBaseUrl: origin,
    uploadDir: absoluteDir(env, "UPLOAD_DIR"),
    feedbackDir: absoluteDir(env, "FEEDBACK_DIR"),
    cacheDir: absoluteDir(env, "CACHE_DIR"),
    catalogAssetDir: absoluteDir(env, "CATALOG_ASSET_DIR"),
    hostname,
    port,
    releaseId,
    trustProxy: trust === "true",
    smtpConfigured:
      env.EMAIL_TRANSPORT?.trim() === "connector_relay"
        ? Boolean(env.SMTP_FROM?.trim())
        : Boolean(env.SMTP_HOST?.trim() && env.SMTP_FROM?.trim()),
  }
}
