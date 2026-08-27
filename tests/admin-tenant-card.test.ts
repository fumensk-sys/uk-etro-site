import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"

test("tenant card consolidates profile premise contract documents requests", () => {
  const source = readFileSync(join(process.cwd(), "app/admin/users/[id]/page.tsx"), "utf8")
  assert.match(source, /Профиль/)
  assert.match(source, /Помещение/)
  assert.match(source, /Договор/)
  assert.match(source, /Документы/)
  assert.match(source, /Заявки/)
  assert.match(source, /Деактивировать/)
  assert.match(source, /\/api\/users\/\$\{id\}/)
  assert.match(source, /\/api\/tenant-documents/)
  assert.match(source, /\/api\/requests/)
})
