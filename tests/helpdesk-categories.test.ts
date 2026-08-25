import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { tenantHelpdeskCategories, getRequestCategoryLabel } from "../lib/labels"

test("tenant helpdesk categories match the TZ four values", () => {
  assert.deepEqual([...tenantHelpdeskCategories], ["ELECTRICAL", "PLUMBING", "CLEANING", "OTHER"])
  assert.equal(getRequestCategoryLabel("OTHER"), "Прочее")
})

test("template seed migration inserts realistic request templates only", () => {
  const sql = readFileSync(join(process.cwd(), "prisma/migrations/20260828000100_helpdesk_templates/migration.sql"), "utf8")
  assert.match(sql, /Протечка кровли/)
  assert.match(sql, /Перебои электроснабжения/)
  assert.match(sql, /Уборка после ремонта/)
  assert.match(sql, /RequestTemplate/)
  assert.doesNotMatch(sql, /INSERT INTO "Request"/)
})
