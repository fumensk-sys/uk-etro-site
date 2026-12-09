import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { siteConfig } from "../lib/site-config"

test("home metrics use live catalog facts, marketSince 2020 and never expose raw User.count", () => {
  assert.equal(siteConfig.marketSince, 2020)
  const page = readFileSync(join(process.cwd(), "app/page.tsx"), "utf8")
  assert.match(page, /getCatalogStats/)
  assert.match(page, /stats\.freeCount/)
  assert.match(page, /stats\.freeArea/)
  assert.match(page, /siteConfig\.marketSince/)
  assert.match(page, /На рынке с \$\{siteConfig\.marketSince\} года/)
  assert.doesNotMatch(page, /stats\.tenants/, "сырой счётчик User.count («2 арендатора») запрещён на главной")
  assert.doesNotMatch(page, /запланирован на следующий этап/i)
  assert.doesNotMatch(page, /marquee-track/)
  assert.doesNotMatch(page, /eyebrow-rule/)
  assert.doesNotMatch(page, /transition-all/)
  assert.doesNotMatch(page, /value: "7"/)
  assert.doesNotMatch(page, /value: "12"/)
})
