import assert from "node:assert/strict"
import { test } from "node:test"
import { comparePassword, SESSION_COOKIE_NAME } from "../lib/auth"

test("plaintext stored password never authenticates", async () => {
  assert.equal(await comparePassword("legacy-password", "legacy-password"), false)
})

test("production authentication does not require JWT_SECRET", async () => {
  const environment = process.env as Record<string, string | undefined>
  const previousEnv = environment.NODE_ENV
  const previousSecret = environment.JWT_SECRET
  environment.NODE_ENV = "production"
  delete environment.JWT_SECRET
  try {
    assert.equal(await comparePassword("secret", "$2b$10$LENBF8.DZX9LPpVYQ/ZMj.s9zj4a8Ii5m681EHGyTBxbJulDgwqKG"), false)
    assert.equal(SESSION_COOKIE_NAME, "uketro_session")
  } finally {
    if (previousEnv === undefined) delete environment.NODE_ENV
    else environment.NODE_ENV = previousEnv
    if (previousSecret === undefined) delete environment.JWT_SECRET
    else environment.JWT_SECRET = previousSecret
  }
})
