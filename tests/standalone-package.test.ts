import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { verifyStandaloneLayout } from "../scripts/verify-standalone.mjs"

test("standalone verifier requires server.js public and static and rejects env files", () => {
  const root = mkdtempSync(join(tmpdir(), "uketro-standalone-"))
  mkdirSync(join(root, "public"), { recursive: true })
  mkdirSync(join(root, ".next", "static"), { recursive: true })
  writeFileSync(join(root, "server.js"), "ok")
  writeFileSync(join(root, ".env"), "SECRET=1")
  assert.throws(() => verifyStandaloneLayout(root), /env/i)
  writeFileSync(join(root, ".env.local"), "X=1")
})

test("standalone verifier accepts the required runtime files", () => {
  const root = mkdtempSync(join(tmpdir(), "uketro-standalone-ok-"))
  mkdirSync(join(root, "public"), { recursive: true })
  mkdirSync(join(root, ".next", "static"), { recursive: true })
  writeFileSync(join(root, "server.js"), "ok")
  const manifest = verifyStandaloneLayout(root)
  assert.equal(manifest.ok, true)
})
