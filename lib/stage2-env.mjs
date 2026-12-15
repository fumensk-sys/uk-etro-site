// Переменные окружения Этапа 2 (контракт платформы, раздел 10). Обычный JS без зависимостей:
// его импортирует и scripts/start-standalone.mjs (через runtime-config.mjs), и lib/env.ts.
// Все ключи необязательны; проверяется только формат заданных и согласованность групп.

export class Stage2EnvError extends Error {
  constructor(code, message) {
    super(message)
    this.name = "Stage2EnvError"
    this.code = code
  }
}

function value(env, name) {
  const raw = env[name]
  return typeof raw === "string" && raw.trim() !== "" ? raw.trim() : undefined
}

function intInRange(env, name, min, max, fallback) {
  const raw = value(env, name)
  if (raw === undefined) return fallback
  const number = Number(raw)
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new Stage2EnvError(name, `${name}: целое число от ${min} до ${max}.`)
  }
  return number
}

function bool(env, name, fallback) {
  const raw = value(env, name)
  if (raw === undefined) return fallback
  if (raw !== "true" && raw !== "false") throw new Stage2EnvError(name, `${name}: true или false.`)
  return raw === "true"
}

export function validateStage2Env(env = process.env) {
  const production = env.NODE_ENV === "production"

  const smtpHost = value(env, "SMTP_HOST")
  const smtpFrom = value(env, "SMTP_FROM")
  if (smtpHost && !smtpFrom) throw new Stage2EnvError("SMTP_FROM", "SMTP_FROM обязателен, если задан SMTP_HOST.")
  const smtp = {
    host: smtpHost,
    port: intInRange(env, "SMTP_PORT", 1, 65535, 587),
    user: value(env, "SMTP_USER"),
    password: value(env, "SMTP_PASSWORD"),
    from: smtpFrom,
    secure: bool(env, "SMTP_SECURE", false),
    configured: Boolean(smtpHost && smtpFrom),
  }

  const vapidKeys = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"]
  const vapidSet = vapidKeys.filter((key) => value(env, key))
  if (vapidSet.length > 0 && vapidSet.length < vapidKeys.length) {
    const missing = vapidKeys.filter((key) => !value(env, key))
    throw new Stage2EnvError(missing[0], `Push-уведомления: задайте все три ключа VAPID, не хватает ${missing.join(", ")}.`)
  }
  const vapidSubject = value(env, "VAPID_SUBJECT")
  if (vapidSubject && !/^(mailto:|https:\/\/)/.test(vapidSubject)) {
    throw new Stage2EnvError("VAPID_SUBJECT", "VAPID_SUBJECT начинается с mailto: или https://.")
  }
  const vapid = vapidSubject
    ? { publicKey: value(env, "VAPID_PUBLIC_KEY"), privateKey: value(env, "VAPID_PRIVATE_KEY"), subject: vapidSubject }
    : null

  const ingestTokenSha256 = value(env, "INGEST_TOKEN_SHA256")
  if (ingestTokenSha256 && !/^[0-9a-fA-F]{64}$/.test(ingestTokenSha256)) {
    throw new Stage2EnvError("INGEST_TOKEN_SHA256", "INGEST_TOKEN_SHA256 — sha256 токена коннектора: 64 шестнадцатеричных символа.")
  }
  if (production && env.UKETRO_FEATURE_INGEST === "true" && !ingestTokenSha256) {
    throw new Stage2EnvError("INGEST_TOKEN_SHA256", "Флаг UKETRO_FEATURE_INGEST включён, а INGEST_TOKEN_SHA256 не задан.")
  }

  // Машинный контур LAN-шлюза (lib/api/machine-auth.ts): HMAC-ключи и список адресов.
  const hmacKeys = value(env, "CONNECTOR_HMAC_KEYS")
  if (hmacKeys) {
    for (const part of hmacKeys.split(",").map((item) => item.trim()).filter(Boolean)) {
      const match = /^([a-z0-9._-]{1,64}):(\S+)$/.exec(part)
      const secret = match ? match[2] : ""
      const bytes = /^[0-9a-f]+$/i.test(secret) && secret.length % 2 === 0 ? secret.length / 2 : Math.floor((secret.replace(/=+$/, "").length * 3) / 4)
      if (!match || bytes < 32) {
        throw new Stage2EnvError("CONNECTOR_HMAC_KEYS", "CONNECTOR_HMAC_KEYS: id:секрет через запятую, секрет не короче 32 байт (base64 или hex).")
      }
    }
  }
  const allowedIps = value(env, "CONNECTOR_ALLOWED_IPS")
  if (allowedIps && !allowedIps.split(/[,\s]+/).filter(Boolean).every((item) => /^[0-9a-fA-F.:]+(\/\d{1,3})?$/.test(item))) {
    throw new Stage2EnvError("CONNECTOR_ALLOWED_IPS", "CONNECTOR_ALLOWED_IPS: IP или CIDR через запятую.")
  }
  const tokenOnly = bool(env, "CONNECTOR_AUTH_ALLOW_TOKEN_ONLY", false)
  if (production && env.UKETRO_FEATURE_INGEST === "true" && !hmacKeys && !tokenOnly) {
    throw new Stage2EnvError("CONNECTOR_HMAC_KEYS", "Флаг UKETRO_FEATURE_INGEST включён, а CONNECTOR_HMAC_KEYS не задан: запросы LAN-шлюза должны быть подписаны.")
  }

  const emailTransport = value(env, "EMAIL_TRANSPORT") ?? "direct_smtp"
  if (emailTransport !== "direct_smtp" && emailTransport !== "connector_relay") {
    throw new Stage2EnvError("EMAIL_TRANSPORT", "EMAIL_TRANSPORT: direct_smtp или connector_relay.")
  }
  if (emailTransport === "connector_relay") {
    if (!smtpFrom) throw new Stage2EnvError("SMTP_FROM", "EMAIL_TRANSPORT=connector_relay: задайте SMTP_FROM (разрешённый отправитель).")
    if (production && env.UKETRO_FEATURE_INGEST !== "true") {
      throw new Stage2EnvError("UKETRO_FEATURE_INGEST", "EMAIL_TRANSPORT=connector_relay работает через машинный контур: включите UKETRO_FEATURE_INGEST.")
    }
  }

  // Интеграция ЭДО СБИС (Saby API): все переменные опциональны, чтобы сборка и старт без ключей работали штатно.
  const sbisMode = value(env, "SBIS_API_MODE") ?? "disabled"
  if (sbisMode !== "disabled" && sbisMode !== "mock" && sbisMode !== "live") {
    throw new Stage2EnvError("SBIS_API_MODE", "SBIS_API_MODE: disabled, mock или live.")
  }
  const sbisOauthUrl = value(env, "SBIS_OAUTH_URL") ?? "https://online.sbis.ru/oauth/service/"
  const sbisApiUrl = value(env, "SBIS_API_URL") ?? "https://online.sbis.ru/service/?srv=1"
  for (const [key, rawUrl] of [
    ["SBIS_OAUTH_URL", sbisOauthUrl],
    ["SBIS_API_URL", sbisApiUrl],
  ]) {
    let parsed
    try {
      parsed = new URL(rawUrl)
    } catch {
      throw new Stage2EnvError(key, `${key}: некорректный URL.`)
    }
    const isLoopback = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "[::1]"
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback && !production)) {
      throw new Stage2EnvError(key, `${key}: требуется адрес https://.`)
    }
  }
  const sbisOrgInn = value(env, "SBIS_ORG_INN")
  if (sbisOrgInn && !/^\d{10}(\d{2})?$/.test(sbisOrgInn)) {
    throw new Stage2EnvError("SBIS_ORG_INN", "SBIS_ORG_INN: 10 или 12 цифр.")
  }
  const sbisOrgKpp = value(env, "SBIS_ORG_KPP")
  if (sbisOrgKpp && !/^\d{9}$/.test(sbisOrgKpp)) {
    throw new Stage2EnvError("SBIS_ORG_KPP", "SBIS_ORG_KPP: 9 цифр.")
  }
  const sbisCredentialsConfigured = Boolean(
    value(env, "SBIS_APP_CLIENT_ID") && value(env, "SBIS_APP_SECRET") && value(env, "SBIS_SECRET_KEY"),
  )

  return {
    smtp,
    vapid,
    emailTransport,
    connector: { hmacConfigured: Boolean(hmacKeys), allowlistConfigured: Boolean(allowedIps), tokenOnly },
    ingest: {
      tokenSha256: ingestTokenSha256 ? ingestTokenSha256.toLowerCase() : undefined,
      maxBodyMb: intInRange(env, "INGEST_MAX_BODY_MB", 1, 200, 50),
    },
    sbis: {
      mode: sbisMode,
      oauthUrl: sbisOauthUrl,
      apiUrl: sbisApiUrl,
      orgInn: sbisOrgInn,
      orgKpp: sbisOrgKpp,
      credentialsConfigured: sbisCredentialsConfigured,
    },
  }
}
