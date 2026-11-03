import assert from "node:assert/strict"
import test from "node:test"
import { notificationKey } from "../lib/notifications/events"
import type { RecipientUser } from "../lib/notifications/platform"
import { createNotifier, type EmailChannelState } from "../lib/notifications/service"
import type {
  NewDelivery,
  NewEvent,
  NewNotification,
  NewOutboxMessage,
  NotificationStore,
  RequestContext,
} from "../lib/notifications/store"
import type { StoredRule } from "../lib/notifications/rules"

const NOW = new Date("2026-10-06T08:00:00.000Z")

function user(id: string, role: string, email = `${id}@example.test`): RecipientUser {
  return { id, role, email, firstName: id, lastName: "Тест" }
}

const USERS: RecipientUser[] = [
  user("tenant", "TENANT"),
  user("worker", "EMPLOYEE"),
  user("worker2", "EMPLOYEE"),
  user("head", "DEPT_HEAD"),
  user("admin", "ADMIN"),
  user("noemail", "EMPLOYEE", ""),
]

const REQUEST: RequestContext = {
  id: "r1",
  subject: "Протечка в офисе",
  authorId: "tenant",
  assigneeId: "worker",
  assigneeName: "Иван Петров",
  departmentId: "dep1",
  dueAt: new Date("2026-10-06T12:00:00.000Z"),
  status: "IN_PROGRESS",
  premiseLabel: "Офис 101",
}

function memoryStore(options: { rules?: Record<string, StoredRule>; request?: RequestContext | null; heads?: string[] } = {}) {
  const events: NewEvent[] = []
  const notifications: NewNotification[] = []
  const deliveries: NewDelivery[] = []
  const outbox: NewOutboxMessage[] = []
  const store: NotificationStore = {
    async findRule(type) {
      return options.rules?.[type] ?? null
    },
    async findRequestContext(id) {
      const request = options.request === undefined ? REQUEST : options.request
      return request && request.id === id ? request : null
    },
    async findUsersByIds(ids) {
      return USERS.filter((item) => ids.includes(item.id))
    },
    async findUsersByRoles(roles) {
      return USERS.filter((item) => roles.includes(item.role))
    },
    async findDepartmentHeadIds() {
      return options.heads ?? ["head"]
    },
    async transaction(fn) {
      return fn({
        async insertEvent(event) {
          if (event.idempotencyKey && events.some((row) => row.idempotencyKey === event.idempotencyKey)) return false
          events.push(event)
          return true
        },
        async insertNotifications(rows) {
          notifications.push(...rows)
        },
        async insertDeliveries(rows) {
          deliveries.push(...rows)
        },
        async insertOutbox(rows) {
          outbox.push(...rows)
        },
      })
    },
  }
  return { store, events, notifications, deliveries, outbox }
}

function notifier(store: NotificationStore, email?: EmailChannelState, enabled = true) {
  let counter = 0
  return createNotifier({
    store,
    enabled: () => enabled,
    clock: () => NOW,
    email: email ? () => email : undefined,
    publicOrigin: () => "https://uketro.ru",
    newId: () => `id${++counter}`,
  })
}

const SMTP_ON: EmailChannelState = { configured: true, allowedRecipients: [], maxAttempts: 8 }

test("notify() is a no-op while the notifications flag is off", async () => {
  const memory = memoryStore()
  const result = await notifier(memory.store, SMTP_ON, false)({ type: "request.created", requestId: "r1", actorId: "tenant" })
  assert.deepEqual(result, { status: "skipped", reason: "FEATURE_DISABLED" })
  assert.equal(memory.events.length, 0)
})

test("invalid event is reported without throwing", async () => {
  const memory = memoryStore()
  const result = await notifier(memory.store)({ type: "request.assigned", requestId: "r1" } as never)
  assert.equal(result.status, "invalid")
  assert.equal(memory.events.length, 0)
})

test("new request goes to the department head with a feed item, delivery and queued e-mail", async () => {
  const memory = memoryStore()
  const result = await notifier(memory.store, SMTP_ON)({ type: "request.created", requestId: "r1", actorId: "tenant" })
  assert.equal(result.status, "created")
  assert.deepEqual(memory.notifications.map((row) => row.userId), ["head"])
  assert.match(memory.notifications[0].title, /Протечка в офисе/)
  assert.ok(memory.notifications[0].link?.startsWith("/"))
  const email = memory.deliveries.find((row) => row.channel === "EMAIL")
  assert.equal(email?.status, "CREATED")
  assert.equal(memory.outbox.length, 1)
  assert.equal(memory.outbox[0].status, "PENDING")
  assert.equal(memory.outbox[0].to, "head@example.test")
  // Push до Н5 честно пропущен, а не «отправлен».
  const push = memory.deliveries.find((row) => row.channel === "PUSH")
  assert.deepEqual([push?.status, push?.error], ["SKIPPED", "PUSH_NOT_CONFIGURED"])
})

test("actor does not notify themselves", async () => {
  const memory = memoryStore()
  const result = await notifier(memory.store)({ type: "request.assigned", requestId: "r1", assigneeId: "worker", actorId: "worker" })
  assert.deepEqual(result, { status: "created", eventId: "id1", recipients: 0 })
  assert.equal(memory.notifications.length, 0)
})

test("request.created without a department head falls back to admins", async () => {
  const memory = memoryStore({ heads: [] })
  await notifier(memory.store)({ type: "request.created", requestId: "r1", actorId: "tenant" })
  assert.deepEqual(memory.notifications.map((row) => row.userId), ["admin"])
})

test("SMTP not configured: e-mail delivery is SKIPPED, never SENT", async () => {
  const memory = memoryStore()
  await notifier(memory.store, { configured: false, allowedRecipients: [], maxAttempts: 8 })({
    type: "request.assigned",
    requestId: "r1",
    assigneeId: "worker",
    actorId: "head",
  })
  const email = memory.deliveries.find((row) => row.channel === "EMAIL")
  assert.deepEqual([email?.status, email?.error], ["SKIPPED", "SMTP_NOT_CONFIGURED"])
  assert.deepEqual([memory.outbox[0].status, memory.outbox[0].lastError], ["SKIPPED", "SMTP_NOT_CONFIGURED"])
})

test("recipient without e-mail keeps the feed item and gets no outbox row", async () => {
  const memory = memoryStore()
  await notifier(memory.store, SMTP_ON)({ type: "request.assigned", requestId: "r1", assigneeId: "noemail", actorId: "head" })
  assert.equal(memory.notifications.length, 1)
  assert.equal(memory.deliveries.find((row) => row.channel === "EMAIL")?.error, "NO_EMAIL")
  assert.equal(memory.outbox.length, 0)
})

test("allowed-recipient list skips other addresses", async () => {
  const memory = memoryStore()
  await notifier(memory.store, { configured: true, allowedRecipients: ["@other.test"], maxAttempts: 8 })({
    type: "request.assigned",
    requestId: "r1",
    assigneeId: "worker",
    actorId: "head",
  })
  assert.equal(memory.outbox[0].status, "SKIPPED")
  assert.equal(memory.outbox[0].lastError, "RECIPIENT_NOT_ALLOWED")
})

test("repeat with the same idempotency key (event + object + due) is a duplicate", async () => {
  const memory = memoryStore()
  const notify = notifier(memory.store)
  const dueAt = REQUEST.dueAt!
  const event = {
    type: "request.deadlineApproaching" as const,
    requestId: "r1",
    assigneeId: "worker",
    dueAt,
    idempotencyKey: notificationKey("request.deadlineApproaching", "r1", dueAt),
  }
  assert.equal((await notify(event)).status, "created")
  assert.deepEqual(await notify(event), { status: "duplicate" })
  assert.equal(memory.events.length, 1)
  assert.equal(memory.notifications.length, 1)
})

test("repeat of the same RequestEvent row is a duplicate", async () => {
  const memory = memoryStore()
  const notify = notifier(memory.store)
  const event = { type: "request.accepted" as const, requestId: "r1", requestEventId: "re1", actorId: "worker" }
  assert.equal((await notify(event)).status, "created")
  assert.deepEqual(await notify(event), { status: "duplicate" })
})

test("disabled rule skips the event", async () => {
  const memory = memoryStore({
    rules: { "request.created": { enabled: false, audiences: [], channels: [], titleTemplate: null, bodyTemplate: null } },
  })
  const result = await notifier(memory.store)({ type: "request.created", requestId: "r1", actorId: "tenant" })
  assert.deepEqual(result, { status: "skipped", reason: "RULE_DISABLED" })
})

test("missing request is skipped, not thrown", async () => {
  const memory = memoryStore({ request: null })
  const result = await notifier(memory.store)({ type: "request.created", requestId: "r1" })
  assert.deepEqual(result, { status: "skipped", reason: "OBJECT_NOT_FOUND" })
})

test("completion without acceptance also notifies the department head (ТЗ 3.2.5)", async () => {
  const memory = memoryStore()
  const result = await notifier(memory.store)({
    type: "request.completed",
    requestId: "r1",
    actorId: "worker",
    acceptance: "ABSENT",
    idempotencyKey: "done-r1",
  })
  assert.equal(result.status, "created")
  assert.deepEqual(
    memory.events.map((row) => [row.type, row.idempotencyKey]),
    [
      ["request.completed", "done-r1"],
      ["request.completedWithoutAcceptance", "done-r1:without-acceptance"],
    ],
  )
  const derived = memory.events[1]
  assert.deepEqual(
    memory.notifications.filter((row) => row.eventId === derived.id).map((row) => row.userId),
    ["head"],
  )
})

test("accepted completion produces no extra event", async () => {
  const memory = memoryStore()
  await notifier(memory.store)({ type: "request.completed", requestId: "r1", actorId: "worker", acceptance: "ACCEPTED" })
  assert.deepEqual(memory.events.map((row) => row.type), ["request.completed"])
})

test("with VAPID configured the push delivery waits for the push job", async () => {
  const memory = memoryStore()
  let counter = 0
  const notify = createNotifier({
    store: memory.store,
    clock: () => NOW,
    pushConfigured: () => true,
    newId: () => `id${++counter}`,
  })
  await notify({ type: "request.assigned", requestId: "r1", assigneeId: "worker", actorId: "head" })
  const push = memory.deliveries.find((row) => row.channel === "PUSH")
  assert.deepEqual([push?.status, push?.error], ["CREATED", null])
})
