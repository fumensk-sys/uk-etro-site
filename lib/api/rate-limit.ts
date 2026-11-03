import { consumeRateLimit, type RateLimitScope } from "@/lib/security/request-security"
import { tooManyRequests } from "./errors"

// Ограничение частоты в обработчике (контракт платформы, раздел 3). Хранилище — RateLimitBucket
// в БД, одно на все экземпляры (blue и green). Новые области добавляются в RateLimitScope.

export async function enforceRateLimit(
  input: { scope: RateLimitScope; key: string; limit: number; windowSeconds: number },
  consume: typeof consumeRateLimit = consumeRateLimit,
): Promise<void> {
  const result = await consume(input)
  if (!result.allowed) throw tooManyRequests(result.retryAfterSeconds)
}
