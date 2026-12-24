import assert from "node:assert/strict"
import test from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { PrismaClient } from "@prisma/client"
import type { Actor } from "../lib/api/with-auth"
import { EmployeeBottomNav } from "../components/employee/bottom-nav"
import { createMeterOptionsRoute } from "../lib/billing/meters-options"
import { getStage1NavItems } from "../lib/role-policy"
import { getStage1Surface } from "../lib/stage1-surface"
import { defaultReadingPeriod } from "../components/meters/reading-dialog"
import { meterPlace } from "../components/meters/view"
import { normalizeDecimal } from "../components/meters/http"

// Экраны учёта ресурсов (сценарий 7): справочники форм, доступ к страницам, меню по ролям.

const ON = { UKETRO_FEATURE_METERS: "true" }

function actor(id: string, role: string): Actor {
  return { id, role, email: `${id}@example.test`, firstName: id, lastName: "", departmentId: null, sessionId: `s-${id}` } as Actor
}

const ACTORS: Record<string, Actor> = {
  admin: actor("admin", "ADMIN"),
  emp: actor("emp", "EMPLOYEE"),
  tenant: actor("tenant", "TENANT"),
}

/** Prisma-клиент с двумя запросами справочника: фильтры запроса проверяются в тесте. */
function fakeClient(seen: { userWhere?: unknown; premiseWhere?: unknown }) {
  return {
    building: {
      findMany: async (args: { select: { premises: { where: unknown } } }) => {
        seen.premiseWhere = args.select.premises.where
        return [{ id: "b1", name: "БЦ Сибирь", premises: [{ id: "p101", number: "101" }] }]
      },
    },
    user: {
      findMany: async (args: { where: unknown }) => {
        seen.userWhere = args.where
        return [{ id: "emp", firstName: "Иван", lastName: "Петров", role: "EMPLOYEE" }]
      },
    },
  } as unknown as PrismaClient
}

async function callOptions(env: Record<string, string>, who: string) {
  const seen: { userWhere?: unknown; premiseWhere?: unknown } = {}
  const handler = createMeterOptionsRoute({ env, client: fakeClient(seen), loadActor: async () => ACTORS[who] ?? null })
  const response = await (handler as (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>)(
    new Request("https://uketro.test/api/meters/options"),
    { params: Promise.resolve({}) },
  )
  return { status: response.status, body: (await response.json()) as Record<string, any>, seen }
}

test("meter form options: hidden without the flag and from tenants; staff get buildings and units, only the admin gets staff names", async () => {
  assert.equal((await callOptions({}, "admin")).status, 404)
  assert.equal((await callOptions(ON, "tenant")).status, 404)
  assert.equal((await callOptions(ON, "nobody")).status, 401)

  const admin = await callOptions(ON, "admin")
  assert.equal(admin.status, 200)
  assert.deepEqual(admin.body.responsibles, [{ id: "emp", name: "Петров Иван", role: "EMPLOYEE" }])
  assert.deepEqual(admin.seen.userWhere, { isActive: true, role: { in: ["ADMIN", "DEPT_HEAD", "EMPLOYEE"] } })

  const { status, body, seen } = await callOptions(ON, "emp")
  assert.equal(status, 200)
  assert.deepEqual(body.buildings, [{ id: "b1", name: "БЦ Сибирь", premises: [{ id: "p101", number: "101" }] }])
  assert.deepEqual(body.responsibles, [], "ФИО и роли персонала — только тому, кто назначает ответственных")
  assert.equal(seen.userWhere, undefined, "список сотрудников не запрашивается")
  assert.deepEqual(seen.premiseWhere, { isArchived: false })
  const electricity = body.resources.find((item: { value: string }) => item.value === "ELECTRICITY")
  assert.equal(electricity.label, "Электроэнергия")
  assert.ok(electricity.unit)
})

test("surface: meter screens for staff, employee mobile meters behind meters flag, tariffs and charges without the field employee", () => {
  const staff = ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"]
  const billing = ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER"]
  const employeeCabinet = ["EMPLOYEE", "DEPT_HEAD"]
  for (const path of ["/employee/meters", "/admin/meters", "/admin/meters/m1", "/admin/tariffs", "/admin/charges", "/admin/charges/r1", "/api/meters/options"]) {
    assert.equal(getStage1Surface(path, "GET", { env: {} }).kind, "notFound", path)
  }
  // Без флага meters страница /employee/meters закрыта даже при включённом employeeCabinet.
  assert.deepEqual(
    getStage1Surface("/employee/meters", "GET", { env: { UKETRO_FEATURE_EMPLOYEE_CABINET: "true" } }),
    { kind: "notFound", feature: "meters" },
  )
  assert.deepEqual(getStage1Surface("/employee/meters", "GET", { env: ON }), { kind: "allow", requiredRoles: employeeCabinet })
  assert.deepEqual(getStage1Surface("/admin/meters", "GET", { env: ON }), { kind: "allow", requiredRoles: staff })
  assert.deepEqual(getStage1Surface("/admin/meters/m1", "GET", { env: ON }), { kind: "allow", requiredRoles: staff })
  assert.deepEqual(getStage1Surface("/api/meters/options", "GET", { env: ON }), { kind: "allow", requiredRoles: staff })
  assert.deepEqual(getStage1Surface("/api/meters/readings", "GET", { env: ON }), { kind: "allow", requiredRoles: billing })
  assert.deepEqual(getStage1Surface("/admin/tariffs", "GET", { env: ON }), { kind: "allow", requiredRoles: billing })
  assert.deepEqual(getStage1Surface("/admin/charges", "GET", { env: ON }), { kind: "allow", requiredRoles: billing })
  assert.deepEqual(getStage1Surface("/admin/charges/r1", "GET", { env: ON }), { kind: "allow", requiredRoles: billing })
  assert.equal(getStage1Surface("/admin/meters/m1/readings", "GET", { env: ON }).kind, "notFound")
})

test("employee bottom nav shows 3 tabs for EMPLOYEE and 4 tabs for DEPT_HEAD when meters is enabled", () => {
  const employeeHtml = renderToStaticMarkup(createElement(EmployeeBottomNav, { showTeam: false, showMeters: true }))
  assert.deepEqual(
    [...employeeHtml.matchAll(/href="([^"]+)"/g)].map((match) => match[1]),
    ["/employee", "/employee/meters", "/employee/profile"],
  )
  assert.match(employeeHtml, /Счётчики/)
  assert.doesNotMatch(employeeHtml, /Команда/)

  const deptHeadHtml = renderToStaticMarkup(createElement(EmployeeBottomNav, { showTeam: true, showMeters: true }))
  assert.deepEqual(
    [...deptHeadHtml.matchAll(/href="([^"]+)"/g)].map((match) => match[1]),
    ["/employee", "/employee/team", "/employee/meters", "/employee/profile"],
  )

  const metersOffHtml = renderToStaticMarkup(createElement(EmployeeBottomNav, { showTeam: false, showMeters: false }))
  assert.deepEqual(
    [...metersOffHtml.matchAll(/href="([^"]+)"/g)].map((match) => match[1]),
    ["/employee", "/employee/profile"],
  )
})

test("navigation: meters entry in sidebar for staff (charges via top tabs), meters for tenant, nothing without the flag", () => {
  const hrefs = (role: Parameters<typeof getStage1NavItems>[0], meters = true) =>
    getStage1NavItems(role, { meters }).map((item) => item.href)
  const admin = hrefs("ADMIN")
  assert.deepEqual(admin.slice(admin.indexOf("/admin/requests"), admin.indexOf("/admin/requests") + 2), [
    "/admin/requests",
    "/admin/meters",
  ])
  assert.deepEqual(hrefs("DEPT_HEAD").slice(-1), ["/admin/meters"])
  assert.deepEqual(hrefs("CONTRACT_OFFICER").slice(-1), ["/admin/meters"])
  assert.deepEqual(hrefs("EMPLOYEE").slice(-1), ["/admin/meters"])
  for (const role of ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"] as const) {
    assert.equal(hrefs(role).includes("/admin/charges"), false, `${role}: «Начисления» открываются вкладкой в «Приборах учёта»`)
  }
  assert.deepEqual(hrefs("TENANT"), ["/dashboard", "/dashboard/contracts", "/dashboard/requests", "/dashboard/meters"])
  for (const role of ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE", "TENANT"] as const) {
    const off = hrefs(role, false)
    assert.equal(off.some((href) => href.includes("meters") || href.includes("charges")), false, role)
  }
})

test("reading form defaults: previous month until the 10th, current month after; decimal comma accepted", () => {
  assert.equal(defaultReadingPeriod("2026-11-03"), "2026-10")
  assert.equal(defaultReadingPeriod("2026-11-10"), "2026-10")
  assert.equal(defaultReadingPeriod("2026-11-11"), "2026-11")
  assert.equal(defaultReadingPeriod("2027-01-05"), "2026-12")
  assert.equal(normalizeDecimal(" 1 257,5 "), "1257.5")
})

test("meter place: premise, shared group or the whole building", () => {
  const building = { id: "b1", name: "БЦ Сибирь", address: "Новосибирск" }
  assert.equal(meterPlace({ building, premise: { id: "p1", number: "101" } }), "БЦ Сибирь, помещение 101")
  assert.equal(meterPlace({ building, premise: null, isShared: true, groupName: "2 этаж" }), "БЦ Сибирь, общий прибор: 2 этаж")
  assert.equal(meterPlace({ building, premise: null, isShared: false }), "БЦ Сибирь, прибор здания")
})
