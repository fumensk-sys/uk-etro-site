import assert from "node:assert/strict"
import test from "node:test"
import { createHealthHandlers } from "../lib/health"

test("live does not probe dependencies", async () => {
  let probed = false
  const { GET: live } = createHealthHandlers({
    releaseId: "rel-1",
    async pingDb() {
      probed = true
      throw new Error("db")
    },
  }).live
  const response = await live()
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true, releaseId: "rel-1" })
  assert.equal(probed, false)
})

test("ready returns sanitized 503 without paths or connection strings", async () => {
  const { GET: ready } = createHealthHandlers({
    releaseId: "rel-1",
    async validateConfig() {
      throw new Error("postgresql://secret@127.0.0.1/uk_etro")
    },
  }).ready
  const response = await ready()
  assert.equal(response.status, 503)
  const body = await response.json()
  assert.equal(body.error, "NOT_READY")
  assert.doesNotMatch(JSON.stringify(body), /postgresql:\/\//)
  assert.doesNotMatch(JSON.stringify(body), /\/var\//)
})
