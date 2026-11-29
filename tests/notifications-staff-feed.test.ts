import assert from "node:assert/strict"
import test from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { NotificationFeed } from "../components/notifications/notification-feed"
import { isEmployeeCabinet, pushRegistration, PUSH_SW_URL } from "../components/notifications/push-registration"
import { NOTIFICATION_RULES_HREF, notificationRulesHref } from "../components/notifications/rules-link"
import { getStage1NavItems, type ProductionRole } from "../lib/role-policy"
import { getStage1Surface } from "../lib/stage1-surface"

const STAFF: ProductionRole[] = ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"]
const ON = { UKETRO_FEATURE_NOTIFICATIONS: "true" }

function hrefs(role: ProductionRole, notifications?: boolean) {
  return getStage1NavItems(role, { notifications }).map((item) => item.href)
}

test("menu: «Уведомления» only with the notifications flag, staff → /admin, tenant → /dashboard", () => {
  for (const role of [...STAFF, "TENANT" as const]) {
    assert.ok(!hrefs(role).some((href) => href.endsWith("/notifications")), role)
  }
  for (const role of STAFF) assert.equal(hrefs(role, true).at(-1), "/admin/notifications", role)
  assert.equal(hrefs("TENANT", true).at(-1), "/dashboard/notifications")
  // Остальные пункты не меняются.
  assert.deepEqual(hrefs("DEPT_HEAD", true).slice(0, -1), hrefs("DEPT_HEAD"))
})

test("surface: staff feed page is open to every staff role and closed to the tenant", () => {
  assert.deepEqual(getStage1Surface("/admin/notifications", "GET", { env: {} }), {
    kind: "notFound",
    feature: "notifications",
  })
  assert.deepEqual(getStage1Surface("/admin/notifications", "GET", { env: ON }), {
    kind: "allow",
    requiredRoles: STAFF,
  })
  assert.equal(getStage1Surface("/admin/notifications", "POST", { env: ON }).kind, "notFound")
})

test("staff feed page: flag off → noindex placeholder without data access", async () => {
  const previous = process.env.UKETRO_FEATURE_NOTIFICATIONS
  delete process.env.UKETRO_FEATURE_NOTIFICATIONS
  try {
    const page = await import("../app/admin/notifications/page")
    assert.deepEqual(page.metadata.robots, { index: false, follow: false })
    const html = renderToStaticMarkup(await page.default())
    assert.match(html, /Раздел следующего этапа/)
    assert.doesNotMatch(html, /<button/i)
  } finally {
    if (previous !== undefined) process.env.UKETRO_FEATURE_NOTIFICATIONS = previous
  }
})

test("rules editor link: shown exactly to the roles the surface lets into the editor", () => {
  const decision = getStage1Surface(NOTIFICATION_RULES_HREF, "GET", { env: ON })
  assert.equal(decision.kind, "allow")
  const allowed: string[] = decision.kind === "allow" ? (decision.requiredRoles ?? []) : []
  for (const role of [...STAFF, "TENANT" as const]) {
    assert.equal(notificationRulesHref(role) !== undefined, allowed.includes(role), role)
  }
  assert.equal(notificationRulesHref("ADMIN"), NOTIFICATION_RULES_HREF)
  assert.equal(notificationRulesHref(undefined), undefined)
})

test("feed header: the rules editor link appears only when the page passes it", () => {
  const admin = renderToStaticMarkup(createElement(NotificationFeed, { rulesHref: NOTIFICATION_RULES_HREF }))
  assert.match(admin, /<a[^>]*href="\/admin\/notification-rules"[^>]*>[\s\S]*?Правила уведомлений<\/a>/)
  const tenant = renderToStaticMarkup(createElement(NotificationFeed))
  assert.doesNotMatch(tenant, /notification-rules|Правила уведомлений/)
})

function fakeContainer(existing: Record<string, string>) {
  const calls: string[] = []
  const container = {
    async getRegistration(url?: string) {
      calls.push(`get:${url}`)
      const scope = Object.keys(existing).find((prefix) => (url ?? "/").startsWith(prefix))
      return scope ? ({ scope: existing[scope] } as unknown as ServiceWorkerRegistration) : undefined
    },
    async register(url: string | URL) {
      calls.push(`register:${String(url)}`)
      return { scope: "/" } as unknown as ServiceWorkerRegistration
    },
  }
  return { container, calls }
}

test("push on /employee subscribes through the cabinet sw.js registration (чат 3)", async () => {
  const { container, calls } = fakeContainer({ "/employee": "cabinet" })
  const registration = await pushRegistration(container, "/employee/requests/1")
  assert.equal((registration as unknown as { scope: string }).scope, "cabinet")
  assert.deepEqual(calls, ["get:/employee/requests/1"])
})

test("push without the cabinet registration, or outside /employee, registers /sw-push.js", async () => {
  const employee = fakeContainer({})
  await pushRegistration(employee.container, "/employee")
  assert.deepEqual(employee.calls, ["get:/employee", `register:${PUSH_SW_URL}`])

  const tenant = fakeContainer({ "/employee": "cabinet" })
  await pushRegistration(tenant.container, "/dashboard/notifications")
  assert.deepEqual(tenant.calls, [`register:${PUSH_SW_URL}`])

  assert.equal(isEmployeeCabinet("/employees"), false)
  assert.equal(isEmployeeCabinet("/employee"), true)
})
