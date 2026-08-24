import assert from "node:assert/strict"
import test from "node:test"
import { createMemoryRateLimitRepository } from "../lib/security/rate-limit-repository"
import { makeRateLimiter } from "../lib/security/request-security"

function limiterAt(nowMs: number) {
  return makeRateLimiter({
    repository: createMemoryRateLimitRepository(),
    clock: () => new Date(nowMs),
  })
}

test("login email+IP allows 5 and rejects 6 within 15 minutes", async () => {
  const limiter = limiterAt(1_000_000)
  for (let i = 1; i <= 5; i += 1) {
    const result = await limiter.consumeRateLimit({
      scope: "login-email",
      key: "admin@uketro.ru|10.0.0.1",
      limit: 5,
      windowSeconds: 15 * 60,
    })
    assert.equal(result.allowed, true, `attempt ${i}`)
  }
  const sixth = await limiter.consumeRateLimit({
    scope: "login-email",
    key: "admin@uketro.ru|10.0.0.1",
    limit: 5,
    windowSeconds: 15 * 60,
  })
  assert.equal(sixth.allowed, false)
  assert.ok(sixth.retryAfterSeconds > 0)
})

test("login IP allows 20 and rejects 21 within 15 minutes", async () => {
  const limiter = limiterAt(1_000_000)
  for (let i = 0; i < 20; i += 1) {
    assert.equal(
      (await limiter.consumeRateLimit({
        scope: "login-ip",
        key: "10.0.0.1",
        limit: 20,
        windowSeconds: 15 * 60,
      })).allowed,
      true,
    )
  }
  assert.equal(
    (await limiter.consumeRateLimit({
      scope: "login-ip",
      key: "10.0.0.1",
      limit: 20,
      windowSeconds: 15 * 60,
    })).allowed,
    false,
  )
})

test("reset email+IP allows 3 and rejects 4 within 60 minutes", async () => {
  const limiter = limiterAt(1_000_000)
  for (let i = 0; i < 3; i += 1) {
    assert.equal(
      (await limiter.consumeRateLimit({
        scope: "reset-email",
        key: "user@uketro.ru|10.0.0.2",
        limit: 3,
        windowSeconds: 60 * 60,
      })).allowed,
      true,
    )
  }
  assert.equal(
    (await limiter.consumeRateLimit({
      scope: "reset-email",
      key: "user@uketro.ru|10.0.0.2",
      limit: 3,
      windowSeconds: 60 * 60,
    })).allowed,
    false,
  )
})

test("reset IP allows 10 and rejects 11 within 60 minutes", async () => {
  const limiter = limiterAt(1_000_000)
  for (let i = 0; i < 10; i += 1) {
    assert.equal(
      (await limiter.consumeRateLimit({
        scope: "reset-ip",
        key: "10.0.0.2",
        limit: 10,
        windowSeconds: 60 * 60,
      })).allowed,
      true,
    )
  }
  assert.equal(
    (await limiter.consumeRateLimit({
      scope: "reset-ip",
      key: "10.0.0.2",
      limit: 10,
      windowSeconds: 60 * 60,
    })).allowed,
    false,
  )
})

test("other mutations allow 60 and reject 61 within 60 seconds", async () => {
  const limiter = limiterAt(1_000_000)
  for (let i = 0; i < 60; i += 1) {
    assert.equal(
      (await limiter.consumeRateLimit({
        scope: "mutation",
        key: "user-1|10.0.0.3",
        limit: 60,
        windowSeconds: 60,
      })).allowed,
      true,
    )
  }
  assert.equal(
    (await limiter.consumeRateLimit({
      scope: "mutation",
      key: "user-1|10.0.0.3",
      limit: 60,
      windowSeconds: 60,
    })).allowed,
    false,
  )
})

test("feedback IP allows 5 and rejects 6 within 15 minutes", async () => {
  const limiter = limiterAt(1_000_000)
  for (let i = 0; i < 5; i += 1) {
    assert.equal(
      (await limiter.consumeRateLimit({
        scope: "feedback-ip",
        key: "10.0.0.4",
        limit: 5,
        windowSeconds: 15 * 60,
      })).allowed,
      true,
    )
  }
  assert.equal(
    (await limiter.consumeRateLimit({
      scope: "feedback-ip",
      key: "10.0.0.4",
      limit: 5,
      windowSeconds: 15 * 60,
    })).allowed,
    false,
  )
})

test("rate-limit windows do not bleed into each other", async () => {
  const repository = createMemoryRateLimitRepository()
  let now = 1_000_000
  const limiter = makeRateLimiter({ repository, clock: () => new Date(now) })
  for (let i = 0; i < 5; i += 1) {
    await limiter.consumeRateLimit({
      scope: "login-email",
      key: "admin@uketro.ru|10.0.0.1",
      limit: 5,
      windowSeconds: 15 * 60,
    })
  }
  assert.equal(
    (await limiter.consumeRateLimit({
      scope: "login-email",
      key: "admin@uketro.ru|10.0.0.1",
      limit: 5,
      windowSeconds: 15 * 60,
    })).allowed,
    false,
  )
  now += 15 * 60 * 1000
  assert.equal(
    (await limiter.consumeRateLimit({
      scope: "login-email",
      key: "admin@uketro.ru|10.0.0.1",
      limit: 5,
      windowSeconds: 15 * 60,
    })).allowed,
    true,
  )
})
