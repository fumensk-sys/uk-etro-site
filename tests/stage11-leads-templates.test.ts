import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { helpdeskRequestAccessWhere } from "../lib/helpdesk-history"
import { getStage1Surface } from "../lib/stage1-surface"
import { LEASE_LEAD_TEMPLATE, buildLeadTaskDescription } from "../lib/lead-task"

test("tenant helpdesk queries hide planned CRM tasks", () => {
  assert.deepEqual(helpdeskRequestAccessWhere("ten-1", "TENANT"), { authorId: "ten-1", isPlanned: false })
})

test("tenant can GET request templates", () => {
  const decision = getStage1Surface("/api/request-templates", "GET")
  assert.equal(decision.kind, "allow")
  if (decision.kind === "allow") {
    assert.ok(decision.requiredRoles?.includes("TENANT"))
  }
})

test("lead convert builds task text and lease template name", () => {
  assert.equal(LEASE_LEAD_TEMPLATE, "Обработка заявки на аренду")
  const text = buildLeadTaskDescription({ name: "N", phone: "P", email: "E", comment: "C" })
  assert.match(text, /Имя: N/)
  assert.match(text, /Телефон: P/)
})

test("admin users forms are full-width on mobile", () => {
  for (const rel of ["app/admin/users/page.tsx", "app/admin/users/[id]/page.tsx"]) {
    const source = readFileSync(join(process.cwd(), rel), "utf8")
    assert.match(source, /w-full min-w-0/, rel)
    const widths = [...source.matchAll(/w-\[(\d+)px\]/g)].map((match) => Number(match[1]))
    for (const width of widths) assert.ok(width <= 320, `${rel} ${width}`)
  }
})

test("template fields render in tenant form and admin create dialog", () => {
  const tenant = readFileSync(join(process.cwd(), "app/dashboard/requests/new/page.tsx"), "utf8")
  assert.match(tenant, /templateFields\.map/)
  const admin = readFileSync(join(process.cwd(), "app/admin/requests/page.tsx"), "utf8")
  assert.match(admin, /createForm\.templateId/)
  const templates = readFileSync(join(process.cwd(), "lib/request-templates.ts"), "utf8")
  assert.match(templates, /number/)
  assert.match(templates, /date/)
})

test("cabinet brand uses Cyrillic ETRO", () => {
  const source = readFileSync(join(process.cwd(), "components/dashboard/sidebar.tsx"), "utf8")
  assert.match(source, /УК ЭТРО/)
  assert.doesNotMatch(source, /УК ETRO/)
})

test("leads convert modal posts to convert endpoint", () => {
  const source = readFileSync(join(process.cwd(), "app/admin/leads/page.tsx"), "utf8")
  assert.match(source, /\/api\/leads\/\$\{converting\.id\}\/convert/)
  assert.match(source, /LEASE_LEAD_TEMPLATE/)
})
