import assert from "node:assert/strict"
import test from "node:test"
import { NextRequest } from "next/server"
import { POST } from "../app/api/auth/register/route"

test("public register returns FEATURE_DISABLED and performs no write", async () => {
  const response = await POST(
    new NextRequest("https://uketro.ru/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "lead@company.ru",
        password: "temporary-pass",
        phone: "+70000000000",
        name: "Лид Лидов",
      }),
    }),
  )
  assert.equal(response.status, 404)
  assert.deepEqual(await response.json(), {
    error: "FEATURE_DISABLED",
    feature: "register",
  })
})
