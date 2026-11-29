import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { buildAdminOverview } from "../lib/admin-overview"
import { createAdminOverviewHandler } from "../lib/admin-overview-route"

test("overview tiles are honest zeros when the database is empty", () => {
  const overview = buildAdminOverview({
    newRequests: 0,
    inProgress: 0,
    overdue: 0,
    closedOnTime: 0,
    closed: 0,
    documents: 0,
    freePremises: 0,
    occupiedPremises: 0,
    averageRating: null,
  })
  assert.equal(overview.slaPercent, 0)
  assert.equal(overview.averageRating, 0)
  assert.equal(overview.newRequests, 0)
})

test("SLA percent uses closed requests only", () => {
  const overview = buildAdminOverview({
    newRequests: 2,
    inProgress: 1,
    overdue: 1,
    closedOnTime: 3,
    closed: 4,
    documents: 1,
    freePremises: 5,
    occupiedPremises: 2,
    averageRating: 4.5,
  })
  assert.equal(overview.slaPercent, 75)
  assert.equal(overview.averageRating, 4.5)
})

test("overview is closed without session and forbidden for tenant", async () => {
  const handler = createAdminOverviewHandler({
    requireUser: async () => null,
    loadOverview: async () => {
      throw new Error("should not load")
    },
  })
  const anon = await handler(new Request("https://uketro.ru/api/admin/overview"))
  assert.equal(anon.status, 401)
  const tenantHandler = createAdminOverviewHandler({
    requireUser: async () => ({ id: "t", role: "TENANT" }),
    loadOverview: async () => buildAdminOverview({
      newRequests: 0, inProgress: 0, overdue: 0, closedOnTime: 0, closed: 0,
      documents: 0, freePremises: 0, occupiedPremises: 0, averageRating: null,
    }),
  })
  const tenant = await tenantHandler(new Request("https://uketro.ru/api/admin/overview"))
  assert.equal(tenant.status, 403)
  // Аудит 3.7: сводка по всей УК мастеру не отдаётся.
  const employeeHandler = createAdminOverviewHandler({
    requireUser: async () => ({ id: "e", role: "EMPLOYEE" }),
    loadOverview: async () => {
      throw new Error("should not load")
    },
  })
  assert.equal((await employeeHandler(new Request("https://uketro.ru/api/admin/overview"))).status, 403)
})

test("admin dashboard page renders live tiles not a placeholder", () => {
  // Страница — серверная обёртка (какие плитки ссылки), плитки и запрос — в admin-dashboard.tsx.
  const source = ["app/admin/page.tsx", "app/admin/admin-dashboard.tsx"]
    .map((file) => readFileSync(join(process.cwd(), file), "utf8"))
    .join("\n")
  assert.match(source, /\/api\/admin\/overview/)
  assert.doesNotMatch(source, /FeaturePlaceholder/)
  assert.doesNotMatch(source, /99%|1 000 000|fake/i)
})
