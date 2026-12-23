import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"
import type { Actor } from "../../lib/api/with-auth"

// ТЗ 1.3 и 3.3: протокол настройки через API (только ADMIN, журнал, проверка значений) и
// отзыв web-push подписок при выходе и блокировке.
const prisma = new PrismaClient()
const tag = `settings-${Date.now()}`
const actors: Record<string, Actor> = {}
const KEYS = [
  "notifications.deadlines",
  "requests.recurrence",
  "billing.rules",
  "mail.mailbox_tags",
  "mail.domain_autolink_rules",
]

let routes: ReturnType<typeof import("../../lib/settings/routes").createSettingsRoutes>
let savedSettings: { key: string; value: unknown }[] = []

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>

async function call(handler: unknown, actor: string, options: { method?: string; body?: unknown; params?: Record<string, string> } = {}) {
  const request = new Request("https://uketro.test/api/admin/settings", {
    method: options.method ?? (options.body === undefined ? "GET" : "PATCH"),
    headers: { "x-test-actor": actor, "content-type": "application/json" },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  const response = await (handler as Handler)(request, { params: Promise.resolve(options.params ?? {}) })
  return { status: response.status, body: (await response.json()) as Record<string, any> }
}

before(async () => {
  savedSettings = (await prisma.siteSetting.findMany({ where: { key: { in: KEYS } } })).map((row) => ({ key: row.key, value: row.value }))
  await prisma.siteSetting.deleteMany({ where: { key: { in: KEYS } } })
  for (const [key, role] of [["admin", "ADMIN"], ["head", "DEPT_HEAD"], ["officer", "CONTRACT_OFFICER"], ["emp", "EMPLOYEE"], ["tenant", "TENANT"]] as const) {
    const user = await prisma.user.create({
      data: { email: `${key}-${tag}@itest.local`, password: "x", firstName: key, lastName: "Т", phone: "+70000000000", role },
    })
    actors[key] = { id: user.id, role, email: user.email, firstName: key, lastName: "Т", departmentId: null, sessionId: "s" }
  }
  const { createSettingsRoutes } = await import("../../lib/settings/routes")
  routes = createSettingsRoutes({ client: prisma, loadActor: async (request) => actors[request.headers.get("x-test-actor") ?? ""] ?? null })
})

after(async () => {
  await prisma.siteSetting.deleteMany({ where: { key: { in: KEYS } } })
  for (const row of savedSettings) await prisma.siteSetting.create({ data: { key: row.key, value: row.value as never } })
  const userIds = Object.values(actors).map((actor) => actor.id)
  await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } })
  await prisma.pushSubscription.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.authSession.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.$disconnect()
})

test("settings: defaults of the settings protocol, ADMIN only", async () => {
  assert.equal((await call(routes.list, "nobody")).status, 401)
  for (const role of ["head", "officer", "emp", "tenant"]) {
    assert.equal((await call(routes.list, role)).status, 404, role)
    assert.equal((await call(routes.update, role, { params: { key: "notifications.deadlines" }, body: { unacceptedMinutes: 5 } })).status, 404, role)
  }
  const list = await call(routes.list, "admin")
  assert.equal(list.status, 200)
  assert.deepEqual(list.body.items.map((item: { key: string }) => item.key), KEYS)
  const deadlines = list.body.items[0].value
  assert.equal(deadlines.workHours, "08:00-17:00")
  assert.equal(deadlines.unacceptedMinutes, 120)
  assert.equal(deadlines.reminderLeadMinutes, 120)
  assert.deepEqual(deadlines.workDays, [1, 2, 3, 4, 5])
  assert.equal(list.body.items[1].value.monthEndRule, "CLAMP_TO_MONTH_END")
  assert.equal(list.body.items[2].value.tariffSplit, "BOUNDARY_ONLY")
})

test("settings: admin edits working hours, escalation threshold and the 29–31 rule; changes are audited", async () => {
  const updated = await call(routes.update, "admin", {
    params: { key: "notifications.deadlines" },
    body: { workHours: "09:00-18:00", unacceptedMinutes: 90 },
  })
  assert.equal(updated.status, 200, JSON.stringify(updated.body))
  assert.equal(updated.body.value.workHours, "09:00-18:00")
  assert.equal(updated.body.value.unacceptedMinutes, 90)
  assert.equal(updated.body.value.reminderLeadMinutes, 120, "untouched fields keep their values")

  const { loadDeadlineSettings } = await import("../../lib/notifications/deadlines/settings")
  const effective = await loadDeadlineSettings(prisma, {})
  assert.deepEqual([effective.workStartMinute, effective.workEndMinute, effective.unacceptedWorkingMinutes], [540, 1080, 90])

  const rule = await call(routes.update, "admin", { params: { key: "requests.recurrence" }, body: { businessDayShift: "NEXT_BUSINESS_DAY" } })
  assert.equal(rule.status, 200)
  assert.equal(rule.body.value.businessDayShift, "NEXT_BUSINESS_DAY")
  assert.equal(rule.body.value.monthEndRule, "CLAMP_TO_MONTH_END")

  const audit = await prisma.auditLog.findMany({ where: { actorId: actors.admin.id, action: "siteSetting.update" }, orderBy: { createdAt: "asc" } })
  assert.deepEqual(audit.map((row) => row.entityId), ["notifications.deadlines", "requests.recurrence"])
})

test("settings: invalid values and unknown keys are rejected", async () => {
  for (const body of [{ workHours: "18:00-09:00" }, { unacceptedMinutes: 0 }, { timeZone: "Mars/Olympus" }, { workDays: [8] }, { extra: 1 }]) {
    const response = await call(routes.update, "admin", { params: { key: "notifications.deadlines" }, body })
    assert.equal(response.status, 400, JSON.stringify(body))
  }
  assert.equal((await call(routes.update, "admin", { params: { key: "billing.rules" }, body: { priceBasis: "TAX" } })).status, 400)
  assert.equal((await call(routes.get, "admin", { params: { key: "secrets.anything" } })).status, 404)
  assert.equal((await call(routes.update, "admin", { params: { key: "secrets.anything" }, body: {} })).status, 404)
})

test("push: logout revokes the session's subscriptions, blocking revokes all of the user's", async () => {
  const { createPrismaSessionRepository } = await import("../../lib/auth/session-service")
  const repository = createPrismaSessionRepository()
  const userId = actors.emp.id
  const expiresAt = new Date(Date.now() + 86_400_000)
  const sessions = await Promise.all(
    ["a", "b"].map((suffix) =>
      prisma.authSession.create({ data: { userId, tokenHash: `${tag}-${suffix}`, expiresAt, sessionVersion: 1 } as never }),
    ),
  )
  for (const [index, session] of sessions.entries()) {
    await prisma.pushSubscription.create({
      data: { userId, sessionId: session.id, endpoint: `https://push.example.test/${tag}/${index}`, p256dh: "k", auth: "a", userAgent: "t" },
    })
  }
  await repository.revokeSession(sessions[0].id, new Date())
  const afterLogout = await prisma.pushSubscription.findMany({ where: { userId }, orderBy: { endpoint: "asc" } })
  assert.deepEqual(afterLogout.map((row) => [row.revokedAt !== null, row.revokeReason]), [[true, "SESSION_ENDED"], [false, null]])

  await repository.revokeAllUserSessions(userId, new Date())
  const afterBlock = await prisma.pushSubscription.findMany({ where: { userId } })
  assert.ok(afterBlock.every((row) => row.revokedAt !== null))
})
