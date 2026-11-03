import { existsSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { createHash } from "node:crypto"

function walk(dir, acc = []) {
  if (!existsSync(dir)) return acc
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, acc)
    else acc.push(full)
  }
  return acc
}

export function verifyStandaloneLayout(root) {
  const required = ["server.js", "public", ".next/static", "lib/runtime-config.mjs", "lib/stage2-env.mjs", "scripts/start-standalone.mjs", "scripts/verify-runtime.mjs"]
  for (const rel of required) {
    if (!existsSync(join(root, rel))) {
      throw new Error(`MISSING_${rel}`)
    }
  }
  const files = walk(root)
  if (files.some((file) => /(^|[\\/])\.env($|\.)/.test(file))) {
    throw new Error("FORBIDDEN_ENV")
  }
  const manifest = { ok: true, files: files.length }
  writeFileSync(join(root, "standalone.sha256.json"), JSON.stringify(manifest))
  return manifest
}

const isMain = process.argv[1] && String(process.argv[1]).includes("verify-standalone")
if (isMain) {
  verifyStandaloneLayout(process.argv[2] || process.cwd())
}
