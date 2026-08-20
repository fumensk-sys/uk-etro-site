import assert from "node:assert/strict"
import { test } from "node:test"
import { createRatingToken, verifyRatingInput } from "../lib/request-rating"

test("rating stores a hash, not its raw token", () => {
  const issued = createRatingToken(new Date("2026-08-20T00:00:00.000Z"))
  assert.notEqual(issued.plainToken, issued.tokenHash)
  assert.equal(issued.expiresAt.toISOString(), "2026-09-19T00:00:00.000Z")
})

test("rating accepts only one through five", () => {
  assert.equal(verifyRatingInput({ rating: 5, comment: "Спасибо" }).rating, 5)
  assert.throws(() => verifyRatingInput({ rating: 6, comment: "" }), /от 1 до 5/)
})
