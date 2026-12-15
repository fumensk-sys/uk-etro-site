import { getCapability } from "@/lib/capabilities"

export const SBIS_DEFAULT_OAUTH_URL = "https://online.sbis.ru/oauth/service/"
export const SBIS_DEFAULT_API_URL = "https://online.sbis.ru/service/?srv=1"

export type SbisApiMode = "disabled" | "mock" | "live"

export type SbisPublicConfig = {
  enabled: boolean
  mode: SbisApiMode
  oauthUrl: string
  apiUrl: string
  orgInn: string | null
  orgKpp: string | null
  credentialsConfigured: boolean
}

export type SbisAuthCredentials = {
  appClientId: string
  appSecret: string
  secretKey: string
}

type EnvRecord = NodeJS.ProcessEnv | Record<string, string | undefined>

function trimmed(env: EnvRecord, key: string): string | null {
  const raw = env[key]
  if (typeof raw !== "string") return null
  const value = raw.trim()
  return value.length > 0 ? value : null
}

export function resolveSbisMode(env: EnvRecord = process.env): SbisApiMode {
  const raw = trimmed(env, "SBIS_API_MODE")
  if (raw === "mock" || raw === "live" || raw === "disabled") return raw
  return "disabled"
}

/**
 * Публичная (безопасная) конфигурация СБИС без каких-либо секретов и токенов.
 * Безопасно отдаётся в GET /api/edo/status и диагностику.
 */
export function readSbisPublicConfig(env: EnvRecord = process.env): SbisPublicConfig {
  const enabled = getCapability("edoSbis", env).enabled
  const mode = resolveSbisMode(env)
  const oauthUrl = trimmed(env, "SBIS_OAUTH_URL") ?? SBIS_DEFAULT_OAUTH_URL
  const apiUrl = trimmed(env, "SBIS_API_URL") ?? SBIS_DEFAULT_API_URL
  const orgInn = trimmed(env, "SBIS_ORG_INN")
  const orgKpp = trimmed(env, "SBIS_ORG_KPP")
  const credentialsConfigured = readSbisAuthCredentials(env) !== null

  return {
    enabled,
    mode,
    oauthUrl,
    apiUrl,
    orgInn,
    orgKpp,
    credentialsConfigured,
  }
}

/**
 * Серверные учётные данные сервисной авторизации Saby (oauth/service/).
 * Никогда не сериализуются в БД, API-ответы, логи и клиентский бандл.
 */
export function readSbisAuthCredentials(env: EnvRecord = process.env): SbisAuthCredentials | null {
  const appClientId = trimmed(env, "SBIS_APP_CLIENT_ID")
  const appSecret = trimmed(env, "SBIS_APP_SECRET")
  const secretKey = trimmed(env, "SBIS_SECRET_KEY")
  if (!appClientId || !appSecret || !secretKey) return null
  return { appClientId, appSecret, secretKey }
}

/**
 * Защита от утечки секретов и токенов СБИС в сообщениях об ошибках, логах и EdoSyncState.lastError.
 */
export function redactSbisSecrets(
  input: string,
  options: { env?: EnvRecord; extraSecrets?: ReadonlyArray<string | null | undefined> } = {},
): string {
  let sanitized = input
  const env = options.env ?? process.env
  const literals = [
    trimmed(env, "SBIS_APP_CLIENT_ID"),
    trimmed(env, "SBIS_APP_SECRET"),
    trimmed(env, "SBIS_SECRET_KEY"),
    ...(options.extraSecrets ?? []),
  ].filter((value): value is string => typeof value === "string" && value.length >= 4)

  for (const secret of literals) {
    sanitized = sanitized.split(secret).join("[СКРЫТО]")
  }

  sanitized = sanitized
    .replace(/(x-sbisaccesstoken|x-sbissessionid|authorization)\s*[:=]\s*[^\s,;'"}\]]+/gi, "$1: [СКРЫТО]")
    .replace(/("(?:access_token|token|sid|app_secret|secret_key|app_client_id)"\s*:\s*")[^"]*"/gi, '$1[СКРЫТО]"')
    .replace(/(?:access_token|secret_key|app_secret|sid)\s*=\s*[^\s&;]+/gi, "[СКРЫТО]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [СКРЫТО]")

  return sanitized.slice(0, 1000)
}

/**
 * SSRF-защита для скачивания вложений и печатных PDF-форм из ответов СБИС:
 * разрешаем только домены *.sbis.ru / *.saby.ru либо точный origin настроенного SBIS_API_URL.
 */
export function isAllowedSbisDownloadUrl(rawUrl: string, apiUrl = SBIS_DEFAULT_API_URL): boolean {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false

  let configuredOrigin: string | null = null
  try {
    configuredOrigin = new URL(apiUrl).origin
  } catch {
    configuredOrigin = null
  }
  if (configuredOrigin && parsed.origin === configuredOrigin) {
    return true
  }

  if (parsed.protocol !== "https:") return false
  const host = parsed.hostname.toLowerCase()
  return (
    host === "sbis.ru" ||
    host.endsWith(".sbis.ru") ||
    host === "saby.ru" ||
    host.endsWith(".saby.ru")
  )
}
