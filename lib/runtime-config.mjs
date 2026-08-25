import { isAbsolute } from "node:path"

export class RuntimeConfigError extends Error {
  constructor(code, message = code) {
    super(message)
    this.name = "RuntimeConfigError"
    this.code = code
  }
}

const FEATURE_KEYS = [
  "UKETRO_FEATURE_DOCUMENTS",
  "UKETRO_FEATURE_HELPDESK",
  "UKETRO_FEATURE_ADMIN_PROPERTIES",
  "UKETRO_FEATURE_ADMIN_DOCUMENTS",
  "UKETRO_FEATURE_REPORTS",
  "UKETRO_FEATURE_RATINGS",
  "UKETRO_FEATURE_EXCEL_EXPORT",
  "UKETRO_FEATURE_LANDLORD",
  "UKETRO_FEATURE_ONE_C",
  "UKETRO_FEATURE_SBIS",
  "UKETRO_FEATURE_WEBHOOKS",
  "UKETRO_FEATURE_DRAG_AND_DROP",
  "UKETRO_FEATURE_COMPLEX_EMAIL_TEMPLATES",
  "UKETRO_FEATURE_METERS",
  "UKETRO_FEATURE_TENANT_NOTIFICATIONS",
  "UKETRO_FEATURE_TENANT_SETTINGS",
  "UKETRO_FEATURE_ADMIN_SETTINGS",
]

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
  let origin
  try {
    origin = new URL(appBaseUrl).origin
  } catch {
    throw new RuntimeConfigError("APP_BASE_URL")
  }
  if (env.NODE_ENV === "production" && !origin.startsWith("https://")) {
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

  for (const key of FEATURE_KEYS) {
    if (env[key] === "true") throw new RuntimeConfigError(key)
  }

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
    smtpConfigured: Boolean(env.SMTP_HOST?.trim() && env.SMTP_FROM?.trim()),
  }
}
