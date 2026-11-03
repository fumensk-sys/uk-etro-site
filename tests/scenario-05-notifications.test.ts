/**
 * Сценарий 5 ТЗ 5.1 «Уведомления». Критерий: на совместимом устройстве с
 * разрешением приходит веб-уведомление со ссылкой; отказ от разрешения не
 * блокирует кабинет. Работают внутренняя лента, SMTP и журнал ошибок;
 * блокировка прекращает подписку.
 *
 * Сквозная проверка модуля на данных в памяти: `notify()` → лента (API) →
 * очередь писем (SMTP, повтор, журнал) → push (подписка, ссылка, блокировка).
 */
import assert from "node:assert/strict"
import test from "node:test"
import { DEFAULT_LIMITS } from "../lib/notifications/email/config"
import { createOutboxProcessor, type OutboxStore } from "../lib/notifications/email/outbox"
import type { MailTransport, OutgoingMail } from "../lib/notifications/email/transport"
import type { FeedStore } from "../lib/notifications/feed"
import { createFeedHandlers } from "../lib/notifications/feed-route"
import type { RecipientUser } from "../lib/notifications/platform"
import { createPushProcessor, PushSendError, type PushPayload, type PushStore, type PushTarget } from "../lib/notifications/push/sender"
import { createNotifier } from "../lib/notifications/service"
import type { NewDelivery, NewNotification, NewOutboxMessage, NotificationStore, RequestContext } from "../lib/notifications/store"

const ON = { UKETRO_FEATURE_NOTIFICATIONS: "true" }

function world() {
  let now = new Date("2026-10-06T08:00:00.000Z")
  const users: Array<RecipientUser & { isActive: boolean }> = [
    { id: "tenant", role: "TENANT", email: "tenant@example.test", firstName: "А", lastName: "Арендатор", isActive: true },
    { id: "worker", role: "EMPLOYEE", email: "worker@example.test", firstName: "И", lastName: "Исполнитель", isActive: true },
    { id: "head", role: "DEPT_HEAD", email: "head@example.test", firstName: "Р", lastName: "Руководитель", isActive: true },
  ]
  const request: RequestContext = {
    id: "r1",
    subject: "Протечка",
    authorId: "tenant",
    assigneeId: "worker",
    assigneeName: "И Исполнитель",
    departmentId: "dep1",
    dueAt: new Date("2026-10-06T12:00:00.000Z"),
    status: "ASSIGNED",
    premiseLabel: "Офис 101",
  }
  const notifications: Array<NewNotification & { isRead: boolean; readAt: Date | null }> = []
  const deliveries: Array<NewDelivery & { attempts: number }> = []
  const outbox: Array<NewOutboxMessage & { attempts: number }> = []
  const subscriptions: Array<PushTarget & { userId: string; revokeReason: string | null }> = []
  const keys = new Set<string>()
  let seq = 0

  const store: NotificationStore = {
    async findRule() {
      return null
    },
    async findRequestContext(id) {
      return id === request.id ? request : null
    },
    async findUsersByIds(ids) {
      return users.filter((user) => ids.includes(user.id) && user.isActive)
    },
    async findUsersByRoles(roles) {
      return users.filter((user) => roles.includes(user.role) && user.isActive)
    },
    async findDepartmentHeadIds() {
      return ["head"]
    },
    async transaction(fn) {
      return fn({
        async insertEvent(event) {
          if (event.idempotencyKey && keys.has(event.idempotencyKey)) return false
          if (event.idempotencyKey) keys.add(event.idempotencyKey)
          return true
        },
        async insertNotifications(rows) {
          notifications.push(...rows.map((row) => ({ ...row, isRead: false, readAt: null })))
        },
        async insertDeliveries(rows) {
          deliveries.push(...rows.map((row) => ({ ...row, attempts: 0 })))
        },
        async insertOutbox(rows) {
          outbox.push(...rows.map((row) => ({ ...row, attempts: 0 })))
        },
      })
    },
  }

  const notify = createNotifier({
    store,
    enabled: () => true,
    clock: () => now,
    email: () => ({ configured: true, allowedRecipients: [], maxAttempts: 8 }),
    pushConfigured: () => true,
    publicOrigin: () => "https://uketro.ru",
    newId: () => `id${++seq}`,
  })

  const feedStore: FeedStore = {
    async list(userId, { unreadOnly, skip, take }) {
      const own = notifications.filter((row) => row.userId === userId && (!unreadOnly || !row.isRead)).reverse()
      return { items: own.slice(skip, skip + take).map((row) => ({ ...row, eventType: row.eventType })), total: own.length }
    },
    async countUnread(userId) {
      return notifications.filter((row) => row.userId === userId && !row.isRead).length
    },
    async markRead(userId, target, at) {
      let count = 0
      for (const row of notifications) {
        if (row.userId !== userId || row.isRead || ("ids" in target && !target.ids.includes(row.id))) continue
        Object.assign(row, { isRead: true, readAt: at })
        count += 1
      }
      return count
    },
  }
  const feed = (userId: string) =>
    createFeedHandlers({ env: ON, getUser: async () => ({ id: userId, role: "EMPLOYEE" }), store: () => feedStore, clock: () => now })

  const deliveryStatus = (id: string | null, status: string, error: string | null) => {
    const row = deliveries.find((item) => item.id === id)
    if (row) Object.assign(row, { status, error })
  }

  const outboxStore: OutboxStore = {
    async countSentSince() {
      return 0
    },
    async claimDue(at, limit) {
      return outbox
        .filter((row) => row.status === "PENDING" && row.nextAttemptAt <= at)
        .slice(0, limit)
        .map((row) => {
          row.status = "SENDING"
          row.attempts += 1
          return { ...row, deliveryId: row.deliveryId }
        })
    },
    async claimById() {
      return null
    },
    async finish(email, update) {
      const row = outbox.find((item) => item.id === email.id)!
      Object.assign(row, { status: update.status, lastError: update.error, nextAttemptAt: update.nextAttemptAt ?? row.nextAttemptAt })
      deliveryStatus(email.deliveryId, update.delivery, update.error)
    },
    async skipAllPending() {
      return 0
    },
  }

  const pushStore: PushStore = {
    async claimDue(_at, limit) {
      return deliveries
        .filter((row) => row.channel === "PUSH" && row.status === "CREATED")
        .slice(0, limit)
        .map((row) => {
          row.attempts += 1
          const notification = notifications.find((item) => item.id === row.notificationId)!
          return {
            id: row.id,
            userId: notification.userId,
            eventType: notification.eventType,
            link: notification.link,
            notificationId: notification.id,
            createdAt: notification.createdAt,
            attempts: row.attempts,
          }
        })
    },
    async subscriptionsFor(userId) {
      const own = subscriptions.filter((sub) => sub.userId === userId && !sub.revokeReason)
      const user = users.find((item) => item.id === userId)
      if (!user?.isActive) return { active: [], revoked: own.map((sub) => ({ id: sub.id, reason: "USER_BLOCKED" })) }
      return { active: own, revoked: [] }
    },
    async revoke(ids, reason) {
      for (const sub of subscriptions) if (ids.includes(sub.id) && !sub.revokeReason) sub.revokeReason = reason
    },
    async recordSuccess() {},
    async recordFailure() {},
    async finish(id, status, error) {
      deliveryStatus(id, status, error)
    },
  }

  return {
    users,
    notifications,
    deliveries,
    outbox,
    subscriptions,
    notify,
    feed,
    outboxStore,
    pushStore,
    advance(ms: number) {
      now = new Date(now.getTime() + ms)
    },
    clock: () => now,
  }
}

function smtp(failures: number) {
  const sent: OutgoingMail[] = []
  let left = failures
  const transport: MailTransport = {
    async send(mail) {
      if (left > 0) {
        left -= 1
        throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })
      }
      sent.push(mail)
    },
    close() {},
  }
  return { transport, sent }
}

function pushService() {
  const received: Array<{ target: PushTarget; payload: PushPayload }> = []
  return {
    received,
    sender: async (target: PushTarget, payload: PushPayload) => {
      if (target.endpoint.includes("gone")) throw new PushSendError(410, "PUSH_410")
      received.push({ target, payload })
    },
  }
}

test("С5: на устройстве с разрешением приходит веб-уведомление со ссылкой на объект", async () => {
  const w = world()
  w.subscriptions.push({ id: "s1", userId: "worker", endpoint: "https://push.example.test/s1", p256dh: "p", auth: "a", revokeReason: null })
  await w.notify({ type: "request.assigned", requestId: "r1", assigneeId: "worker", actorId: "head" })
  const push = pushService()
  const report = await createPushProcessor({ store: w.pushStore, sender: () => push.sender, clock: w.clock }).processBatch()
  assert.equal(report.sent, 1)
  assert.equal(push.received.length, 1)
  const link = w.notifications[0].link
  assert.ok(link && link.startsWith("/") && link.includes("r1"), "ссылка ведёт на заявку внутри кабинета")
  assert.equal(push.received[0].payload.url, link)
  // Текст внешнего уведомления без подробностей заявки (ТЗ 3.3.4).
  assert.doesNotMatch(`${push.received[0].payload.title} ${push.received[0].payload.body}`, /Протечка|Офис 101/)
  assert.equal(w.deliveries.find((row) => row.channel === "PUSH")?.status, "SENT")
})

test("С5: отказ от разрешения не блокирует кабинет — уведомление есть в ленте и на почте", async () => {
  const w = world()
  // Подписки нет: пользователь отказал браузеру в разрешении.
  await w.notify({ type: "request.assigned", requestId: "r1", assigneeId: "worker", actorId: "head" })
  await createPushProcessor({ store: w.pushStore, sender: () => pushService().sender, clock: w.clock }).processBatch()
  assert.deepEqual(
    [w.deliveries.find((row) => row.channel === "PUSH")?.status, w.deliveries.find((row) => row.channel === "PUSH")?.error],
    ["SKIPPED", "NO_SUBSCRIPTION"],
  )
  const body = await (await w.feed("worker").list(new Request("https://uketro.ru/api/notifications"))).json()
  assert.equal(body.items.length, 1)
  assert.equal(w.outbox.filter((row) => row.to === "worker@example.test").length, 1)
})

test("С5: работает внутренняя лента — уведомление видно, отмечается прочитанным, чужие не видны", async () => {
  const w = world()
  await w.notify({ type: "request.assigned", requestId: "r1", assigneeId: "worker", actorId: "head" })
  const worker = w.feed("worker")
  const before = await (await worker.list(new Request("https://uketro.ru/api/notifications"))).json()
  assert.deepEqual([before.items.length, before.unreadCount], [1, 1])
  const mark = await worker.markRead(
    new Request("https://uketro.ru/api/notifications/read", { method: "POST", body: JSON.stringify({ all: true }), headers: { "content-type": "application/json" } }),
  )
  assert.deepEqual(await mark.json(), { updated: 1, unreadCount: 0 })
  const tenant = await (await w.feed("tenant").list(new Request("https://uketro.ru/api/notifications"))).json()
  assert.equal(tenant.items.length, 0)
  // «Передано каналу» и «прочитано» различаются (ТЗ 3.3.5): прочтение не меняет статус доставки.
  assert.equal(w.deliveries.find((row) => row.channel === "EMAIL")?.status, "CREATED")
})

test("С5: работают SMTP и журнал ошибок — недоступный сервер, ошибка в журнале, доставка после восстановления", async () => {
  const w = world()
  await w.notify({ type: "request.assigned", requestId: "r1", assigneeId: "worker", actorId: "head" })
  const mail = smtp(1)
  const outbox = createOutboxProcessor({
    store: w.outboxStore,
    transport: async () => mail.transport,
    limits: () => DEFAULT_LIMITS,
    clock: w.clock,
    random: () => 0.5,
  })
  const first = await outbox.processBatch()
  assert.equal(first.retried, 1)
  assert.equal(w.outbox[0].status, "PENDING")
  assert.match(w.outbox[0].lastError ?? "", /^ECONNREFUSED/)
  assert.equal(w.deliveries.find((row) => row.channel === "EMAIL")?.status, "CREATED", "ошибка не выдаётся за доставку")

  w.advance(61_000)
  const second = await outbox.processBatch()
  assert.equal(second.sent, 1)
  assert.equal(mail.sent[0].to, "worker@example.test")
  assert.equal(w.outbox[0].status, "SENT")
  assert.equal(w.deliveries.find((row) => row.channel === "EMAIL")?.status, "SENT")
})

test("С5: блокировка пользователя прекращает подписку", async () => {
  const w = world()
  w.subscriptions.push({ id: "s1", userId: "worker", endpoint: "https://push.example.test/s1", p256dh: "p", auth: "a", revokeReason: null })
  w.users.find((user) => user.id === "worker")!.isActive = false
  // Заблокированному уведомления не создаются; подписка отзывается при первой же попытке отправки.
  w.deliveries.push({ id: "d-old", notificationId: "n-old", channel: "PUSH", status: "CREATED", error: null, attempts: 0 })
  w.notifications.push({
    id: "n-old",
    userId: "worker",
    eventId: "e-old",
    eventType: "request.assigned",
    title: "т",
    body: "т",
    link: "/admin/requests/r1",
    createdAt: w.clock(),
    isRead: false,
    readAt: null,
  })
  const push = pushService()
  const report = await createPushProcessor({ store: w.pushStore, sender: () => push.sender, clock: w.clock }).processBatch()
  assert.equal(push.received.length, 0)
  assert.equal(w.subscriptions[0].revokeReason, "USER_BLOCKED")
  assert.equal(report.revoked, 1)

  const result = await w.notify({ type: "request.assigned", requestId: "r1", assigneeId: "worker", actorId: "head" })
  assert.deepEqual(result.status === "created" ? result.recipients : null, 0)
})
