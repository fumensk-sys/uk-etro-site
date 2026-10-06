import assert from "node:assert/strict"
import test from "node:test"
import { NOTIFICATION_EVENT_TYPES } from "../lib/notifications/events"
import type { StoredRule } from "../lib/notifications/rules"
import { createRuleHandlers, type RuleAdminStore, type StoredRuleRow } from "../lib/notifications/rules-route"
import { getStage1Surface } from "../lib/stage1-surface"

const ON = { UKETRO_FEATURE_NOTIFICATIONS: "true" }
const NOW = new Date("2026-10-06T08:00:00.000Z")

function memoryRules() {
  const rows = new Map<string, StoredRuleRow>()
  const removedBy: string[] = []
  const store: RuleAdminStore = {
    async list() {
      return [...rows.values()]
    },
    async upsert(eventType, rule: StoredRule, updatedById) {
      const row = { ...rule, eventType, updatedAt: NOW, updatedById }
      rows.set(eventType, row)
      return row
    },
    async remove(eventType, actorId) {
      removedBy.push(actorId)
      return rows.delete(eventType)
    },
  }
  return { store, rows, removedBy }
}

function handlers(store: RuleAdminStore, options: { role?: string | null; env?: Record<string, string>; origin?: boolean } = {}) {
  return createRuleHandlers({
    env: options.env ?? ON,
    getUser: async () => (options.role === null ? null : { id: "admin1", role: options.role ?? "ADMIN" }),
    store: () => store,
    requireSameOrigin: () => {
      if (options.origin === false) throw new Error("ORIGIN")
    },
  })
}

const ctx = (eventType: string) => ({ params: Promise.resolve({ eventType }) })

function put(body: unknown) {
  return new Request("https://uketro.ru/api/admin/notification-rules/x", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

const VALID = {
  enabled: true,
  audiences: ["ASSIGNEE", "DEPARTMENT_HEAD"],
  channels: ["EMAIL"],
  titleTemplate: "Назначена заявка: {{subject}}",
  bodyTemplate: "{{#dueAt}}Срок: {{dueAt}}{{/dueAt}}",
}

test("rules API is 404 while the flag is off and admin-only otherwise", async () => {
  const { store } = memoryRules()
  const list = new Request("https://uketro.ru/api/admin/notification-rules")
  assert.equal((await handlers(store, { env: {} }).list(list)).status, 404)
  assert.equal((await handlers(store, { role: null }).list(list)).status, 401)
  assert.equal((await handlers(store, { role: "EMPLOYEE" }).list(list)).status, 403)
  assert.equal((await handlers(store, { role: "TENANT" }).update(put(VALID), ctx("request.assigned"))).status, 403)
})

test("list returns every event with defaults", async () => {
  const { store } = memoryRules()
  const body = await (await handlers(store).list(new Request("https://uketro.ru/api/admin/notification-rules"))).json()
  assert.equal(body.rules.length, NOTIFICATION_EVENT_TYPES.length)
  const created = body.rules.find((rule: { eventType: string }) => rule.eventType === "request.created")
  assert.equal(created.customized, false)
  assert.deepEqual(created.audiences, ["DEPARTMENT_HEAD"])
  assert.equal(created.channels[0], "IN_APP")
  assert.ok(body.audiences.some((option: { key: string }) => option.key === "ROLE_ADMIN"))
})

test("saving a rule stores it with the feed channel and the editor id", async () => {
  const memory = memoryRules()
  const response = await handlers(memory.store).update(put(VALID), ctx("request.assigned"))
  assert.equal(response.status, 200)
  const { rule } = await response.json()
  assert.deepEqual(rule.channels, ["IN_APP", "EMAIL"])
  assert.equal(rule.customized, true)
  assert.equal(rule.title, "Назначена заявка: {{subject}}")
  const row = memory.rows.get("request.assigned")!
  assert.deepEqual([row.updatedById, row.channels], ["admin1", ["IN_APP", "EMAIL"]])
})

test("unknown variables, unclosed blocks and bad audiences are rejected", async () => {
  const memory = memoryRules()
  const feed = handlers(memory.store)
  const unknown = await feed.update(put({ ...VALID, titleTemplate: "{{password}}" }), ctx("request.assigned"))
  assert.equal(unknown.status, 400)
  assert.equal((await unknown.json()).code, "TEMPLATE_INVALID")
  assert.equal((await feed.update(put({ ...VALID, bodyTemplate: "{{#dueAt}}без конца" }), ctx("request.assigned"))).status, 400)
  assert.equal((await feed.update(put({ ...VALID, audiences: ["EVERYONE"] }), ctx("request.assigned"))).status, 400)
  assert.equal((await feed.update(put({ ...VALID, audiences: [] }), ctx("request.assigned"))).status, 400)
  assert.equal((await feed.update(put({ ...VALID, extra: 1 }), ctx("request.assigned"))).status, 400)
  assert.equal(memory.rows.size, 0)
})

test("a disabled event may have no audiences", async () => {
  const memory = memoryRules()
  const response = await handlers(memory.store).update(put({ ...VALID, enabled: false, audiences: [] }), ctx("request.paused"))
  assert.equal(response.status, 200)
})

test("unknown event type is 404; foreign origin is 403", async () => {
  const memory = memoryRules()
  assert.equal((await handlers(memory.store).update(put(VALID), ctx("request.unknown"))).status, 404)
  assert.equal((await handlers(memory.store).update(put(VALID), ctx("__proto__"))).status, 404)
  assert.equal((await handlers(memory.store, { origin: false }).update(put(VALID), ctx("request.assigned"))).status, 403)
})

test("reset removes the stored rule and returns defaults", async () => {
  const memory = memoryRules()
  await handlers(memory.store).update(put(VALID), ctx("request.assigned"))
  const response = await handlers(memory.store).reset(
    new Request("https://uketro.ru/api/admin/notification-rules/request.assigned", { method: "DELETE" }),
    ctx("request.assigned"),
  )
  const { rule } = await response.json()
  assert.equal(rule.customized, false)
  assert.equal(memory.rows.size, 0)
  assert.deepEqual(memory.removedBy, ["admin1"], "автор сброса уходит в журнал действий")
})

test("surface: rules API and page are ADMIN-only; the feed is open to every cabinet role", () => {
  const env = { UKETRO_FEATURE_NOTIFICATIONS: "true" }
  const admin = { kind: "allow", requiredRoles: ["ADMIN"] }
  assert.deepEqual(getStage1Surface("/api/admin/notification-rules", "GET", { env }), admin)
  assert.deepEqual(getStage1Surface("/api/admin/notification-rules/request.created", "PUT", { env }), admin)
  assert.deepEqual(getStage1Surface("/api/admin/notification-rules/request.created", "DELETE", { env }), admin)
  assert.deepEqual(getStage1Surface("/admin/notification-rules", "GET", { env }), admin)
  assert.deepEqual(getStage1Surface("/api/admin/notification-rules", "POST", { env }), { kind: "notFound" })
  for (const path of ["/api/notifications", "/api/notifications/unread-count"]) {
    const decision = getStage1Surface(path, "GET", { env })
    assert.equal(decision.kind, "allow", path)
    for (const role of ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE", "TENANT"]) {
      assert.ok(decision.kind === "allow" && decision.requiredRoles?.includes(role as never), `${path} ${role}`)
    }
  }
  assert.deepEqual(getStage1Surface("/api/notifications", "GET", { env: {} }), { kind: "notFound", feature: "notifications" })
})
