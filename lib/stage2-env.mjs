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

  return {
    smtp,
    vapid,
    ingest: {
      tokenSha256: ingestTokenSha256 ? ingestTokenSha256.toLowerCase() : undefined,
      maxBodyMb: intInRange(env, "INGEST_MAX_BODY_MB", 1, 200, 50),
    },
  }
}
