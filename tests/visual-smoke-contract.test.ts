import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "capture-acceptance.mjs"),
  "utf8",
)

test("acceptance capture keeps origin https://uketro.ru and never logs secrets", () => {
  assert.match(source, /https:\/\/uketro\.ru/)
  assert.match(source, /320/)
  assert.doesNotMatch(source, /password/)
  assert.doesNotMatch(source, /cookie/i)
})
