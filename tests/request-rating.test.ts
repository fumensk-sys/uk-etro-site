import assert from "node:assert/strict"
import { test } from "node:test"
import {
  createFirstCompletionTransition,
  createRatingToken,
  verifyRatingInput,
} from "../lib/request-rating"

test("rating stores a hash, not its raw token", () => {
  const issued = createRatingToken(new Date("2026-08-20T00:00:00.000Z"))
  assert.notEqual(issued.plainToken, issued.tokenHash)
  assert.equal(issued.expiresAt.toISOString(), "2026-09-19T00:00:00.000Z")
})

test("rating accepts only one through five", () => {
  assert.equal(verifyRatingInput({ rating: 5, comment: "Спасибо" }).rating, 5)
  assert.throws(() => verifyRatingInput({ rating: 6, comment: "" }), /от 1 до 5/)
})

test("first completion only matches requests that have never completed", () => {
  const now = new Date("2026-08-20T00:00:00.000Z")
  const transition = createFirstCompletionTransition(now)

  assert.deepEqual(transition.where, { completedAt: null })
  assert.equal(transition.data.completedAt, now)
  assert.equal(transition.data.ratingTokenHash, transition.ratingToken.tokenHash)
  assert.equal(transition.data.ratingTokenExpiresAt, transition.ratingToken.expiresAt)
  assert.equal(transition.data.ratingTokenUsedAt, null)
})
