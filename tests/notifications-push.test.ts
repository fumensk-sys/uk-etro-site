import assert from "node:assert/strict"
import test from "node:test"
import { readVapidConfig } from "../lib/notifications/push/config"
import {
  createPushProcessor,
  pushPayload,
  PushSendError,
  type PushDelivery,
  type PushPayload,
  type PushStore,
  type PushTarget,
} from "../lib/notifications/push/sender"
import { createSubscriptionHandlers, type NewSubscription, type SubscriptionStore } from "../lib/notifications/push/subscriptions-route"
import { getStage1Surface } from "../lib/stage1-surface"

const NOW = new Date("2026-10-06T08:00:00.000Z")

type Sub = PushTarget & { userId: string; session: "active" | "ended" | "expired"; revokedAt: Date | null; revokeReason: string | null }

function delivery(id: string, overrides: Partial<PushDelivery> = {}): PushDelivery & { status: string; error: string | null } {
  return {
    id,
    userId: "u1",
    eventType: "document.published",
    link: "/dashboard/contracts",
    notificationId: `n-${id}`,
    createdAt: NOW,
    attempts: 0,
    status: "CREATED",
    error: null,
    ...overrides,
  }
}

function memoryPush(deliveries: Array<ReturnType<typeof delivery>>, subs: Sub[], userBlocked = false) {
  const store: PushStore = {
    async claimDue(_now, limit) {
      return deliveries
        .filter((row) => row.status === "CREATED")
        .slice(0, limit)
        .map((row) => {
          row.attempts += 1
          return { ...row }
        })
    },
    async subscriptionsFor(userId) {
      const own = subs.filter((sub) => sub.userId === userId && !sub.revokedAt)
      const active: PushTarget[] = []
      const revoked: Array<{ id: string; reason: string }> = []
      for (const sub of own) {
        if (userBlocked) revoked.push({ id: sub.id, reason: "USER_BLOCKED" })
        else if (sub.session === "ended") revoked.push({ id: sub.id, reason: "SESSION_ENDED" })
        else if (sub.session === "expired") revoked.push({ id: sub.id, reason: "SESSION_EXPIRED" })
        else active.push(sub)
      }
      return { active, revoked }
    },
    async revoke(ids, reason, now) {
      for (const sub of subs) {
        if (ids.includes(sub.id) && !sub.revokedAt) Object.assign(sub, { revokedAt: now, revokeReason: reason })
      }
    },
    async recordSuccess() {},
    async recordFailure() {},
    async finish(id, status, error) {
      Object.assign(deliveries.find((row) => row.id === id)!, { status, error })
    },
  }
  return store
}

function sub(id: string, overrides: Partial<Sub> = {}): Sub {
  return {
    id,
    userId: "u1",
    endpoint: `https://push.example.test/${id}`,
    p256dh: "p",
    auth: "a",
    session: "active",
    revokedAt: null,
    revokeReason: null,
    ...overrides,
  }
}

function recorder(fail: (target: PushTarget) => PushSendError | null = () => null) {
  const sent: Array<{ target: PushTarget; payload: PushPayload }> = []
  return {
    sent,
    sender: async (target: PushTarget, payload: PushPayload) => {
      const error = fail(target)
      if (error) throw error
      sent.push({ target, payload })
    },
  }
}

function processor(store: PushStore, sender: ReturnType<typeof recorder>["sender"] | null, now = NOW) {
  return createPushProcessor({ store, sender: () => sender, clock: () => now })
}

test("push text is neutral and the link stays internal (ТЗ 3.3.4)", () => {
  const payload = pushPayload({ eventType: "document.published", link: "/dashboard/contracts", notificationId: "n1" })
  assert.equal(payload.title, "ООО «УК ЭТРО»")
  assert.equal(payload.url, "/dashboard/contracts")
  assert.equal(pushPayload({ eventType: "x", link: "https://evil.example", notificationId: "n" }).url, "/")
  assert.equal(pushPayload({ eventType: "x", link: "//evil.example", notificationId: "n" }).url, "/")
})

test("accepted by the push service → SENT on every active device", async () => {
  const deliveries = [delivery("d1")]
  const subs = [sub("s1"), sub("s2")]
  const push = recorder()
  const report = await processor(memoryPush(deliveries, subs), push.sender).processBatch()
  assert.equal(report.sent, 1)
  assert.equal(push.sent.length, 2)
  assert.equal(deliveries[0].status, "SENT")
})

test("logout or blocked user: subscriptions are revoked and nothing is sent", async () => {
  const deliveries = [delivery("d1")]
  const subs = [sub("s1", { session: "ended" }), sub("s2", { session: "expired" })]
  const push = recorder()
  const report = await processor(memoryPush(deliveries, subs), push.sender).processBatch()
  assert.equal(push.sent.length, 0)
  assert.deepEqual(subs.map((item) => item.revokeReason), ["SESSION_ENDED", "SESSION_EXPIRED"])
  assert.deepEqual([deliveries[0].status, deliveries[0].error, report.revoked], ["SKIPPED", "NO_SUBSCRIPTION", 2])

  const blocked = [sub("s3")]
  const later = [delivery("d2")]
  await processor(memoryPush(later, blocked, true), push.sender).processBatch()
  assert.equal(blocked[0].revokeReason, "USER_BLOCKED")
  assert.equal(push.sent.length, 0)
})

test("410 Gone revokes the subscription", async () => {
  const deliveries = [delivery("d1")]
  const subs = [sub("gone"), sub("ok")]
  const push = recorder((target) => (target.id === "gone" ? new PushSendError(410, "PUSH_410") : null))
  await processor(memoryPush(deliveries, subs), push.sender).processBatch()
  assert.equal(subs[0].revokeReason, "GONE")
  assert.equal(subs[1].revokedAt, null)
  assert.equal(deliveries[0].status, "SENT")
})

test("transient failure is retried, then FAILED after the attempt limit", async () => {
  const deliveries = [delivery("d1")]
  const subs = [sub("s1")]
  const push = recorder(() => new PushSendError(503, "PUSH_503"))
  const store = memoryPush(deliveries, subs)
  await processor(store, push.sender).processBatch()
  assert.deepEqual([deliveries[0].status, deliveries[0].error], ["CREATED", "PUSH_503"])
  await processor(store, push.sender).processBatch()
  await processor(store, push.sender).processBatch()
  assert.deepEqual([deliveries[0].status, deliveries[0].attempts], ["FAILED", 3])
})

test("VAPID not configured → SKIPPED, never SENT", async () => {
  const deliveries = [delivery("d1")]
  const report = await processor(memoryPush(deliveries, [sub("s1")]), null).processBatch()
  assert.equal(report.configured, false)
  assert.deepEqual([deliveries[0].status, deliveries[0].error], ["SKIPPED", "PUSH_NOT_CONFIGURED"])
})

test("stale push is not delivered", async () => {
  const deliveries = [delivery("d1", { createdAt: new Date(NOW.getTime() - 7 * 3_600_000) })]
  const push = recorder()
  await processor(memoryPush(deliveries, [sub("s1")]), push.sender).processBatch()
  assert.equal(push.sent.length, 0)
  assert.deepEqual([deliveries[0].status, deliveries[0].error], ["FAILED", "PUSH_EXPIRED"])
})

test("VAPID config is all-or-nothing and validated", () => {
  const publicKey = "B".repeat(87)
  const privateKey = "k".repeat(43)
  assert.equal(readVapidConfig({}), null)
  assert.equal(readVapidConfig({ VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey }), null)
  assert.equal(readVapidConfig({ VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: "http://x" }), null)
  assert.deepEqual(readVapidConfig({ VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: "mailto:it@uketro.ru" }), {
    publicKey,
    privateKey,
    subject: "mailto:it@uketro.ru",
  })
})

// --- API подписки ---

function memorySubscriptions() {
  const rows: Array<NewSubscription & { revokedAt: Date | null; reason: string | null }> = []
  const store: SubscriptionStore = {
    async upsert(subscription) {
      const existing = rows.find((row) => row.endpoint === subscription.endpoint)
      if (existing) Object.assign(existing, subscription, { revokedAt: null, reason: null })
      else rows.push({ ...subscription, revokedAt: null, reason: null })
    },
    async trim(userId, keep, now) {
      const active = rows.filter((row) => row.userId === userId && !row.revokedAt)
      for (const row of active.slice(0, Math.max(0, active.length - keep))) Object.assign(row, { revokedAt: now, reason: "LIMIT" })
    },
    async revokeByEndpoint(userId, endpoint, reason, now) {
      const row = rows.find((item) => item.userId === userId && item.endpoint === endpoint && !item.revokedAt)
      if (!row) return false
      Object.assign(row, { revokedAt: now, reason })
      return true
    },
  }
  return { store, rows }
}

const KEYS = { p256dh: "B".repeat(87), auth: "a".repeat(22) }

function subscriptionApi(store: SubscriptionStore, options: { publicKey?: string | null; session?: { userId: string; sessionId: string } | null; env?: Record<string, string> } = {}) {
  return createSubscriptionHandlers({
    env: options.env ?? { UKETRO_FEATURE_NOTIFICATIONS: "true" },
    getSession: async () => (options.session === undefined ? { userId: "u1", sessionId: "sess1" } : options.session),
    store: () => store,
    publicKey: () => (options.publicKey === undefined ? "PUBLIC" : options.publicKey),
    clock: () => NOW,
    maxPerUser: 2,
  })
}

function post(url: string, body: unknown) {
  return new Request(`https://uketro.ru${url}`, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "Test/1.0" },
    body: JSON.stringify(body),
  })
}

test("subscribe binds the browser to the current user and session", async () => {
  const memory = memorySubscriptions()
  const response = await subscriptionApi(memory.store).subscribe(post("/api/push/subscribe", { endpoint: "https://push.example.test/1", keys: KEYS }))
  assert.equal(response.status, 200)
  assert.deepEqual(
    [memory.rows[0].userId, memory.rows[0].sessionId, memory.rows[0].userAgent],
    ["u1", "sess1", "Test/1.0"],
  )
})

test("subscribe rejects non-https endpoints, bad keys and missing VAPID", async () => {
  const memory = memorySubscriptions()
  const api = subscriptionApi(memory.store)
  assert.equal((await api.subscribe(post("/api/push/subscribe", { endpoint: "http://push.example.test/1", keys: KEYS }))).status, 400)
  assert.equal((await api.subscribe(post("/api/push/subscribe", { endpoint: "https://u:p@push.example.test/1", keys: KEYS }))).status, 400)
  assert.equal((await api.subscribe(post("/api/push/subscribe", { endpoint: "https://push.example.test/1", keys: { p256dh: "x", auth: "y" } }))).status, 400)
  const off = subscriptionApi(memory.store, { publicKey: null })
  assert.equal((await off.subscribe(post("/api/push/subscribe", { endpoint: "https://push.example.test/1", keys: KEYS }))).status, 503)
  assert.equal(memory.rows.length, 0)
})

test("per-user subscription limit revokes the oldest", async () => {
  const memory = memorySubscriptions()
  const api = subscriptionApi(memory.store)
  for (const index of [1, 2, 3]) {
    await api.subscribe(post("/api/push/subscribe", { endpoint: `https://push.example.test/${index}`, keys: KEYS }))
  }
  assert.deepEqual(memory.rows.map((row) => row.reason), ["LIMIT", null, null])
})

test("unsubscribe revokes only the caller's subscription", async () => {
  const memory = memorySubscriptions()
  await subscriptionApi(memory.store, { session: { userId: "u2", sessionId: "s2" } }).subscribe(
    post("/api/push/subscribe", { endpoint: "https://push.example.test/other", keys: KEYS }),
  )
  const api = subscriptionApi(memory.store)
  const foreign = await api.unsubscribe(post("/api/push/unsubscribe", { endpoint: "https://push.example.test/other" }))
  assert.deepEqual(await foreign.json(), { unsubscribed: false })
  assert.equal(memory.rows[0].revokedAt, null)
})

test("push API: flag off → 404, no session → 401, config exposes only the public key", async () => {
  const memory = memorySubscriptions()
  const request = new Request("https://uketro.ru/api/push/config")
  assert.equal((await subscriptionApi(memory.store, { env: {} }).config(request)).status, 404)
  assert.equal((await subscriptionApi(memory.store, { session: null }).config(request)).status, 401)
  assert.deepEqual(await (await subscriptionApi(memory.store).config(request)).json(), { enabled: true, publicKey: "PUBLIC" })
  const env = { UKETRO_FEATURE_NOTIFICATIONS: "true" }
  const subscribe = getStage1Surface("/api/push/subscribe", "POST", { env })
  assert.equal(subscribe.kind, "allow")
  assert.ok(subscribe.kind === "allow" && ["DEPT_HEAD", "CONTRACT_OFFICER", "TENANT"].every((role) => subscribe.requiredRoles?.includes(role as never)))
  assert.deepEqual(getStage1Surface("/api/push/subscribe", "GET", { env }), { kind: "notFound" })
  assert.deepEqual(getStage1Surface("/api/push/subscribe", "POST", { env: {} }), { kind: "notFound", feature: "notifications" })
})
