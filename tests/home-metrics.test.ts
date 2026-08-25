import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { siteConfig } from "../lib/site-config"

test("home metrics come from live catalog stats and marketSince 2020", () => {
  assert.equal(siteConfig.marketSince, 2020)
  const page = readFileSync(join(process.cwd(), "app/page.tsx"), "utf8")
  assert.match(page, /getCatalogStats/)
  assert.match(page, /stats\.buildings/)
  assert.match(page, /stats\.tenants/)
  assert.match(page, /siteConfig\.marketSince/)
  assert.match(page, /на рынке с 2020 года/)
  assert.doesNotMatch(page, /value: \"7\"/)
  assert.doesNotMatch(page, /value: \"12\"/)
  const catalog = readFileSync(join(process.cwd(), "lib/catalog.ts"), "utf8")
  assert.match(catalog, /role: \"TENANT\"/)
})
