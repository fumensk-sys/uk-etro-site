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
  mkdirSync(join(root, "lib"), { recursive: true })
  mkdirSync(join(root, "scripts"), { recursive: true })
  writeFileSync(join(root, "server.js"), "ok")
  writeFileSync(join(root, "lib", "runtime-config.mjs"), "export {}")
  writeFileSync(join(root, "lib", "stage2-env.mjs"), "export {}")
  writeFileSync(join(root, "scripts", "start-standalone.mjs"), "ok")
  writeFileSync(join(root, "scripts", "verify-runtime.mjs"), "ok")
  writeFileSync(join(root, ".env"), "SECRET=1")
  assert.throws(() => verifyStandaloneLayout(root), /env/i)
  writeFileSync(join(root, ".env.local"), "X=1")
})

test("standalone verifier accepts the required runtime files", () => {
  const root = mkdtempSync(join(tmpdir(), "uketro-standalone-ok-"))
  mkdirSync(join(root, "public"), { recursive: true })
  mkdirSync(join(root, ".next", "static"), { recursive: true })
  writeFileSync(join(root, "server.js"), "ok")
  mkdirSync(join(root, "lib"), { recursive: true })
  mkdirSync(join(root, "scripts"), { recursive: true })
  writeFileSync(join(root, "lib", "runtime-config.mjs"), "export {}")
  writeFileSync(join(root, "lib", "stage2-env.mjs"), "export {}")
  writeFileSync(join(root, "scripts", "start-standalone.mjs"), "ok")
  writeFileSync(join(root, "scripts", "verify-runtime.mjs"), "ok")
  const manifest = verifyStandaloneLayout(root)
  assert.equal(manifest.ok, true)
})

test("standalone verifier requires stage2-env.mjs next to runtime-config.mjs", () => {
  const root = mkdtempSync(join(tmpdir(), "uketro-standalone-stage2-"))
  mkdirSync(join(root, "public"), { recursive: true })
  mkdirSync(join(root, ".next", "static"), { recursive: true })
  mkdirSync(join(root, "lib"), { recursive: true })
  mkdirSync(join(root, "scripts"), { recursive: true })
  writeFileSync(join(root, "server.js"), "ok")
  writeFileSync(join(root, "lib", "runtime-config.mjs"), "export {}")
  writeFileSync(join(root, "scripts", "start-standalone.mjs"), "ok")
  writeFileSync(join(root, "scripts", "verify-runtime.mjs"), "ok")
  assert.throws(() => verifyStandaloneLayout(root), /stage2-env/)
})
