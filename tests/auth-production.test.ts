import assert from "node:assert/strict"
import { test } from "node:test"
import { generateAccessToken } from "../lib/auth"

test("production JWT refuses a default secret", () => {
  const environment = process.env as Record<string, string | undefined>
  const previousEnv = environment.NODE_ENV
  const previousSecret = environment.JWT_SECRET
  environment.NODE_ENV = "production"
  delete environment.JWT_SECRET
  try {
    assert.throws(() => generateAccessToken({ userId: "user-1", role: "ADMIN" }), /JWT_SECRET is not set/)
  } finally {
    if (previousEnv === undefined) delete environment.NODE_ENV
    else environment.NODE_ENV = previousEnv
    if (previousSecret === undefined) delete environment.JWT_SECRET
    else environment.JWT_SECRET = previousSecret
  }
})
