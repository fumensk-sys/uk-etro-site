import { createHash } from "node:crypto"
import type { RateLimitRepository } from "@/lib/security/rate-limit-repository"

/**
 * Ограничения публичной формы обращения. Хранилище — общая таблица
 * RateLimitBucket, поэтому лимит один на все процессы. Окно считается здесь же,
 * а не через makeRateLimiter: список его областей принадлежит платформе.
 * После PR «Права, журнал…» заменяется на enforceRateLimit из lib/api/rate-limit.ts.
 */
export const INQUIRY_LIMITS = {
  ip: { scope: "inquiry-ip", limit: 5, windowSeconds: 15 * 60 },
  contact: { scope: "inquiry-contact", limit: 3, windowSeconds: 60 * 60 },
} as const

export const INQUIRY_TOKEN_SCOPE = "inquiry-form-token"

export type LimitDecision = { allowed: boolean; retryAfterSeconds: number }

export function hashKey(value: string) {
  return createHash("sha256").update(value).digest("hex")
}

export async function consumeWindowLimit(
  repository: RateLimitRepository,
  input: { scope: string; key: string; limit: number; windowSeconds: number },
  now: Date = new Date(),
): Promise<LimitDecision> {
  const windowMs = input.windowSeconds * 1000
  const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs)
  const count = await repository.increment({ scope: input.scope, keyHash: hashKey(input.key), windowStart })
  if (count <= input.limit) return { allowed: true, retryAfterSeconds: 0 }
  return {
    allowed: false,
    retryAfterSeconds: Math.max(1, Math.ceil((windowStart.getTime() + windowMs - now.getTime()) / 1000)),
  }
}

/** Первое предъявление токена формы возвращает true, повторное — false. */
export async function claimFormToken(
  repository: RateLimitRepository,
  token: { nonce: string; issuedAt: number },
): Promise<boolean> {
  const count = await repository.increment({
    scope: INQUIRY_TOKEN_SCOPE,
    keyHash: hashKey(token.nonce),
    windowStart: new Date(token.issuedAt),
  })
  return count === 1
}

/** Ключи лимита по контакту: последние 10 цифр телефона и электронная почта в нижнем регистре. */
export function contactLimitKeys(contact: { phone: string; email: string | null }): string[] {
  const keys: string[] = []
  const digits = contact.phone.replace(/\D/g, "")
  if (digits.length >= 10) keys.push(`phone:${digits.slice(-10)}`)
  const email = contact.email?.trim().toLowerCase()
  if (email) keys.push(`email:${email}`)
  return keys
}
