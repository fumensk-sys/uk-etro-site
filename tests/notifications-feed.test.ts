import assert from "node:assert/strict"
import test from "node:test"
import type { FeedItem, FeedStore, MarkReadTarget } from "../lib/notifications/feed"
import { createFeedHandlers } from "../lib/notifications/feed-route"

const ON = { UKETRO_FEATURE_NOTIFICATIONS: "true" }
const NOW = new Date("2026-10-06T08:00:00.000Z")

function item(id: string, userId: string, overrides: Partial<FeedItem> = {}): FeedItem & { userId: string } {
  return {
    id,
    userId,
    eventType: "request.assigned",
    title: `Уведомление ${id}`,
    body: "Текст",
    link: "/admin/requests/r1",
    createdAt: NOW,
    readAt: null,
    isRead: false,
    ...overrides,
  }
}

function memoryFeed(rows: Array<FeedItem & { userId: string }>) {
  const marks: Array<{ userId: string; target: MarkReadTarget }> = []
  const store: FeedStore = {
    async list(userId, { unreadOnly, skip, take }) {
      const own = rows.filter((row) => row.userId === userId && (!unreadOnly || !row.isRead))
      return { items: own.slice(skip, skip + take), total: own.length }
    },
    async countUnread(userId) {
      return rows.filter((row) => row.userId === userId && !row.isRead).length
    },
    async markRead(userId, target, now) {
      marks.push({ userId, target })
      let count = 0
      for (const row of rows) {
        if (row.userId !== userId || row.isRead) continue
        if ("ids" in target && !target.ids.includes(row.id)) continue
        row.isRead = true
        row.readAt = now
        count += 1
      }
      return count
    },
  }
  return { store, rows, marks }
}

function handlers(store: FeedStore, options: { env?: Record<string, string>; userId?: string | null; origin?: boolean } = {}) {
  return createFeedHandlers({
    env: options.env ?? ON,
    getUser: async () => (options.userId === null ? null : { id: options.userId ?? "u1", role: "EMPLOYEE" }),
    store: () => store,
    requireSameOrigin: () => {
      if (options.origin === false) throw new Error("ORIGIN")
    },
    clock: () => NOW,
  })
}

function post(body: unknown) {
  return new Request("https://uketro.ru/api/notifications/read", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
}

test("feed API is 404 FEATURE_DISABLED while the flag is off", async () => {
  const feed = handlers(memoryFeed([]).store, { env: {} })
  const response = await feed.list(new Request("https://uketro.ru/api/notifications"))
  assert.equal(response.status, 404)
  assert.deepEqual(await response.json(), { error: "FEATURE_DISABLED", feature: "notifications" })
})

test("feed API requires a session", async () => {
  const feed = handlers(memoryFeed([]).store, { userId: null })
  assert.equal((await feed.unreadCount(new Request("https://uketro.ru/api/notifications/unread-count"))).status, 401)
})

test("list returns only the user's items, newest page and unread count", async () => {
  const memory = memoryFeed([item("a", "u1"), item("b", "u1", { isRead: true }), item("c", "u2")])
  const response = await handlers(memory.store).list(new Request("https://uketro.ru/api/notifications?filter=unread"))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get("cache-control"), "no-store")
  const body = await response.json()
  assert.deepEqual(body.items.map((row: { id: string }) => row.id), ["a"])
  assert.deepEqual([body.total, body.unreadCount, body.page, body.pageSize], [1, 1, 1, 20])
})

test("unsafe links are not exposed to the client", async () => {
  const memory = memoryFeed([item("a", "u1", { link: "https://evil.example/x" }), item("b", "u1", { link: "//evil.example" })])
  const body = await (await handlers(memory.store).list(new Request("https://uketro.ru/api/notifications"))).json()
  assert.deepEqual(body.items.map((row: { link: string | null }) => row.link), [null, null])
})

test("bad query is a 400", async () => {
  const response = await handlers(memoryFeed([]).store).list(new Request("https://uketro.ru/api/notifications?pageSize=1000"))
  assert.equal(response.status, 400)
})

test("mark read touches only the caller's notifications", async () => {
  const memory = memoryFeed([item("a", "u1"), item("c", "u2")])
  const response = await handlers(memory.store).markRead(post({ ids: ["a", "c", "a"] }))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { updated: 1, unreadCount: 0 })
  assert.deepEqual(memory.marks[0], { userId: "u1", target: { ids: ["a", "c"] } })
  assert.equal(memory.rows[1].isRead, false)
})

test("mark all read", async () => {
  const memory = memoryFeed([item("a", "u1"), item("b", "u1")])
  const body = await (await handlers(memory.store).markRead(post({ all: true }))).json()
  assert.deepEqual(body, { updated: 2, unreadCount: 0 })
})

test("mark read rejects foreign origin and malformed bodies", async () => {
  const memory = memoryFeed([item("a", "u1")])
  assert.equal((await handlers(memory.store, { origin: false }).markRead(post({ all: true }))).status, 403)
  assert.equal((await handlers(memory.store).markRead(post("not json"))).status, 400)
  assert.equal((await handlers(memory.store).markRead(post({ all: false }))).status, 400)
  assert.equal((await handlers(memory.store).markRead(post({ ids: [] }))).status, 400)
  assert.equal(memory.marks.length, 0)
})
