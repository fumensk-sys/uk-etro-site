import assert from "node:assert/strict"
import { test } from "node:test"
import jwt from "jsonwebtoken"
import { NextRequest } from "next/server"
import middleware from "../middleware"

test("production middleware rejects a fallback-signed auth cookie without a JWT secret", async () => {
  const environment = process.env as Record<string, string | undefined>
  const previousEnv = environment.NODE_ENV
  const previousSecret = environment.JWT_SECRET
  environment.NODE_ENV = "production"
  delete environment.JWT_SECRET

  try {
    const fallbackToken = jwt.sign(
      { userId: "user-1", role: "ADMIN" },
      "dev-jwt-secret-change-me",
      { expiresIn: "1h" }
    )
    const request = new NextRequest("https://app.example.test/admin", {
      headers: { cookie: `auth_token=${fallbackToken}` },
    })

    const response = await middleware(request)
    const location = response.headers.get("location")
    const setCookie = response.headers.get("set-cookie")

    assert.equal(response.status, 307)
    assert.ok(location)
    assert.equal(new URL(location).pathname, "/login")
    assert.equal(new URL(location).searchParams.get("next"), "/admin")
    assert.match(setCookie ?? "", /auth_token=;/)
    assert.match(setCookie ?? "", /Max-Age=0/)
  } finally {
    if (previousEnv === undefined) delete environment.NODE_ENV
    else environment.NODE_ENV = previousEnv
    if (previousSecret === undefined) delete environment.JWT_SECRET
    else environment.JWT_SECRET = previousSecret
  }
})
