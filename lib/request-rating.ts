import { createHash, randomBytes } from "node:crypto"

const RATING_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000

export function hashRatingToken(token: string) {
  return createHash("sha256").update(token).digest("hex")
}

export function createRatingToken(now: Date) {
  const plainToken = randomBytes(32).toString("base64url")

  return {
    plainToken,
    tokenHash: hashRatingToken(plainToken),
    expiresAt: new Date(now.getTime() + RATING_TOKEN_TTL_MS),
  }
}

export function createFirstCompletionTransition(now: Date) {
  const ratingToken = createRatingToken(now)

  return {
    ratingToken,
    where: { completedAt: null },
    data: {
      completedAt: now,
      ratingTokenHash: ratingToken.tokenHash,
      ratingTokenExpiresAt: ratingToken.expiresAt,
      ratingTokenUsedAt: null,
    },
  }
}

export function verifyRatingInput(input: unknown) {
  if (!input || typeof input !== "object") {
    throw new Error("Передайте данные для оценки.")
  }

  const { rating, comment } = input as { rating?: unknown; comment?: unknown }

  if (typeof rating !== "number" || !Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new Error("Оценка должна быть от 1 до 5.")
  }

  if (typeof comment !== "string") {
    throw new Error("Комментарий должен быть текстом.")
  }

  return { rating, comment: comment.trim() }
}
