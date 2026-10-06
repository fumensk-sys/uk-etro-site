import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"

/**
 * Одноразовый токен формы обращения (ТЗ 3.1.2, защита от массовой отправки).
 *
 * Токен выдаёт GET /api/inquiries/form-token при открытии формы. Он подписан
 * HMAC-SHA256 и несёт время выдачи, поэтому сервер без хранения состояния
 * проверяет подпись и время заполнения: быстрее 3 секунд форму заполняет только
 * программа, старше суток — устаревшая вкладка. Повторное использование токена
 * отсекает обработчик через таблицу RateLimitBucket.
 */

const VERSION = "v1"
const CLOCK_SKEW_MS = 60_000

export const FORM_TOKEN_MIN_FILL_MS = 3_000
export const FORM_TOKEN_MAX_AGE_MS = 24 * 60 * 60 * 1000

export type FormTokenCheck =
  | { ok: true; issuedAt: number; nonce: string }
  | { ok: false; reason: "malformed" | "signature" | "too-fast" | "expired" }

export type FormTokens = {
  issue(): string
  verify(token: unknown): FormTokenCheck
}

export function createFormTokens(options: {
  secret: Buffer
  now?: () => number
  random?: (size: number) => Buffer
  minFillMs?: number
  maxAgeMs?: number
}): FormTokens {
  const now = options.now ?? Date.now
  const random = options.random ?? randomBytes
  const minFillMs = options.minFillMs ?? FORM_TOKEN_MIN_FILL_MS
  const maxAgeMs = options.maxAgeMs ?? FORM_TOKEN_MAX_AGE_MS

  function sign(payload: string) {
    return createHmac("sha256", options.secret).update(payload).digest("base64url")
  }

  function issue() {
    const payload = `${VERSION}.${now()}.${random(16).toString("hex")}`
    return `${payload}.${sign(payload)}`
  }

  function verify(token: unknown): FormTokenCheck {
    if (typeof token !== "string" || token.length > 200) return { ok: false, reason: "malformed" }
    const parts = token.split(".")
    if (parts.length !== 4 || parts[0] !== VERSION) return { ok: false, reason: "malformed" }
    const [, issuedRaw, nonce, signature] = parts
    if (!/^\d{1,15}$/.test(issuedRaw) || !/^[0-9a-f]{32}$/.test(nonce)) return { ok: false, reason: "malformed" }

    const expected = Buffer.from(sign(`${VERSION}.${issuedRaw}.${nonce}`))
    const actual = Buffer.from(signature)
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      return { ok: false, reason: "signature" }
    }

    const issuedAt = Number(issuedRaw)
    const age = now() - issuedAt
    if (age < -CLOCK_SKEW_MS) return { ok: false, reason: "malformed" }
    if (age < minFillMs) return { ok: false, reason: "too-fast" }
    if (age > maxAgeMs) return { ok: false, reason: "expired" }
    return { ok: true, issuedAt, nonce }
  }

  return { issue, verify }
}

/**
 * Ключ подписи: INQUIRY_FORM_SECRET (не короче 32 символов), иначе случайный ключ
 * процесса. Случайного ключа достаточно для одного процесса Node на слот; если
 * запросы обслуживают несколько процессов, им нужен общий INQUIRY_FORM_SECRET.
 */
export function resolveFormTokenSecret(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): Buffer {
  const configured = env.INQUIRY_FORM_SECRET?.trim()
  if (configured && configured.length >= 32) return Buffer.from(configured, "utf8")
  const holder = globalThis as unknown as { __uketroInquiryFormKey?: Buffer }
  holder.__uketroInquiryFormKey ??= randomBytes(32)
  return holder.__uketroInquiryFormKey
}
