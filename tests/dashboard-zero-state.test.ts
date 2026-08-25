import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import {
  TenantDashboardView,
  buildTenantDashboardModel,
} from "../lib/tenant-dashboard"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")

test("empty aggregates render zeros and mark disabled modules unavailable", () => {
  const model = buildTenantDashboardModel({
    activeContracts: 0,
    documentsCount: 0,
    openRequests: 0,
    documentsEnabled: false,
    helpdeskEnabled: false,
  })
  const html = renderToStaticMarkup(createElement(TenantDashboardView, { model, firstName: "Анна" }))
  assert.match(html, /Анна/)
  assert.match(html, />0</)
  assert.match(html, /недоступн/i)
  assert.doesNotMatch(html, /href="\/dashboard\/contracts"/)
  assert.doesNotMatch(html, /href="\/dashboard\/requests"/)
  assert.doesNotMatch(html, /href="\/dashboard\/meters"/)
})

test("dashboard page never imports mock-data", () => {
  const source = readFileSync(join(root, "app", "dashboard", "page.tsx"), "utf8")
  assert.doesNotMatch(source, /mock-data/)
})
