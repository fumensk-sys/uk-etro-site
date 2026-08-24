import assert from "node:assert/strict"
import test from "node:test"
import { requireCapability } from "../lib/route-guards"

test("requireCapability returns null only when the flag is the exact string true", async () => {
  assert.equal(requireCapability("documents", { UKETRO_FEATURE_DOCUMENTS: "true" }), null)
})

test("requireCapability returns FEATURE_DISABLED 404 when the flag is missing", async () => {
  const response = requireCapability("documents", {})
  assert.ok(response)
  assert.equal(response.status, 404)
  assert.equal(response.headers.get("cache-control"), "no-store")
  assert.deepEqual(await response.json(), {
    error: "FEATURE_DISABLED",
    feature: "documents",
  })
})

test("requireCapability stays closed for TRUE and 1", async () => {
  for (const value of ["TRUE", "1", "True", "yes"]) {
    const response = requireCapability("helpdesk", { UKETRO_FEATURE_HELPDESK: value })
    assert.ok(response, `expected closed for ${value}`)
    assert.equal(response.status, 404)
    assert.deepEqual(await response.json(), {
      error: "FEATURE_DISABLED",
      feature: "helpdesk",
    })
  }
})
