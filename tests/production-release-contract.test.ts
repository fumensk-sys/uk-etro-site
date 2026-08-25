import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")

function read(rel: string) {
  return readFileSync(join(root, rel), "utf8")
}

test("active release docs and env example contain no JWT_SECRET", () => {
  assert.doesNotMatch(read(".env.example"), /JWT_SECRET/)
  assert.doesNotMatch(read("docs/DEPLOY.md"), /JWT_SECRET/)
  assert.doesNotMatch(read("docs/ADMIN-GUIDE.md"), /JWT_SECRET/)
  assert.doesNotMatch(read("package.json"), /prisma:seed/)
})

test("integrations stay fail-closed as unconditional 404", () => {
  assert.match(read("docs/INTEGRATIONS.md"), /404/)
  assert.doesNotMatch(read("docs/DEPLOY.md"), /db push/)
  assert.doesNotMatch(read("docs/DEPLOY.md"), /migrate dev/)
})
