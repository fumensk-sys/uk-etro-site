import assert from "node:assert/strict"
import test from "node:test"
import { getStage1Surface } from "../lib/stage1-surface"

test("health probes are GET-only and other unknown APIs stay closed", () => {
  assert.equal(getStage1Surface("/api/health/live", "GET").kind, "allow")
  assert.equal(getStage1Surface("/api/health/ready", "GET").kind, "allow")
  assert.equal(getStage1Surface("/api/health/live", "POST").kind, "notFound")
  assert.equal(getStage1Surface("/api/health/ready", "POST").kind, "notFound")
  assert.equal(getStage1Surface("/api/unknown", "GET").kind, "notFound")
})
