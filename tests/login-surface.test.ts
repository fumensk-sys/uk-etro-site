import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "app", "login", "login-client.tsx"),
  "utf8",
)

test("login surface has email password recovery and submit only", () => {
  assert.match(source, /id=\"email\"/)
  assert.match(source, /id=\"password\"/)
  assert.match(source, /forgot-password/)
  assert.match(source, /Войти/)
  assert.doesNotMatch(source, /href=\"\/register\"/)
  assert.doesNotMatch(source, /демо/i)
  assert.doesNotMatch(source, /demo/i)
  assert.doesNotMatch(source, /тестов(ый|ая|ые)/i)
  assert.doesNotMatch(source, /admin@/)
  assert.doesNotMatch(source, /password123/i)
})
