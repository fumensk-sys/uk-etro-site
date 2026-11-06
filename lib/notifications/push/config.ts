/**
 * Настройки Web Push (ТЗ 3.3.4). Ключи VAPID задаются только переменными
 * окружения в закрытом EnvironmentFile (docs/PUSH-GUIDE.md):
 *   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY — пара ключей (`npx web-push generate-vapid-keys`);
 *   VAPID_SUBJECT — контакт оператора: `mailto:…` или `https://…`.
 * Без любого из них канал не настроен: доставка помечается «пропущено».
 */
type Env = NodeJS.ProcessEnv | Record<string, string | undefined>

export type VapidConfig = {
  publicKey: string
  privateKey: string
  subject: string
}

const BASE64URL = /^[A-Za-z0-9_-]+$/

export function readVapidConfig(env: Env = process.env): VapidConfig | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim() ?? ""
  const privateKey = env.VAPID_PRIVATE_KEY?.trim() ?? ""
  const subject = env.VAPID_SUBJECT?.trim() ?? ""
  if (!publicKey || !privateKey || !subject) return null
  // Открытый ключ — точка P-256 (65 байт → 87 символов base64url), закрытый — 32 байта (43 символа).
  if (!BASE64URL.test(publicKey) || publicKey.length !== 87) return null
  if (!BASE64URL.test(privateKey) || privateKey.length !== 43) return null
  if (!/^mailto:\S+@\S+$/.test(subject) && !/^https:\/\/\S+$/.test(subject)) return null
  return { publicKey, privateKey, subject }
}

export function isPushConfigured(env: Env = process.env): boolean {
  return readVapidConfig(env) !== null
}

/** Подписок на одного пользователя: при превышении отзываются самые старые. */
export const MAX_SUBSCRIPTIONS_PER_USER = 10
/** Push старше этого срока не отправляется: устарел, человек увидит его в ленте. */
export const PUSH_MAX_AGE_MS = 6 * 3_600_000
export const PUSH_MAX_ATTEMPTS = 3
/** Сколько хранит push-сервис, если устройство не в сети. */
export const PUSH_TTL_SECONDS = 6 * 3_600
