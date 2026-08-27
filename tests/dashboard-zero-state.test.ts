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

test("unbound tenant sees admin phone zero-state", () => {
  const model = buildTenantDashboardModel({
    activeContracts: 0,
    documentsCount: 0,
    openRequests: 0,
    documentsEnabled: true,
    helpdeskEnabled: true,
    unboundMessage: "Помещение не привязано — обратитесь к администратору: +7 (383) 278-72-51",
  })
  const html = renderToStaticMarkup(createElement(TenantDashboardView, { model }))
  assert.match(html, /Помещение не привязано/)
  assert.match(html, /278-72-51/)
})

test("dashboard and request pages mention unbound zero-state", () => {
  const dashboard = readFileSync(join(root, "app", "dashboard", "page.tsx"), "utf8")
  const requests = readFileSync(join(root, "app", "dashboard", "requests", "page.tsx"), "utf8")
  assert.match(dashboard, /unboundMessage/)
  assert.match(requests, /Помещение не привязано/)
})
