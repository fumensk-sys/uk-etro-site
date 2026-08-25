import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { listTransferEntries } from "../scripts/package-transfer.mjs"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")

test("transfer inventory includes env.example and excludes secrets seed and uploads", () => {
  const entries = listTransferEntries(root)
  assert.equal(entries.includes(".env.example"), true)
  assert.equal(entries.includes(".env"), false)
  assert.equal(entries.some((item) => item.startsWith(".env.") && item !== ".env.example"), false)
  assert.equal(entries.includes("prisma/seed.ts"), false)
  assert.equal(entries.includes("TEST_USERS_LOCAL.txt"), false)
  assert.equal(entries.some((item) => item.startsWith("uploads/")), false)
})
