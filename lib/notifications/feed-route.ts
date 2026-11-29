/**
 * API ленты уведомлений (ТЗ 3.3.1, 3.3.5):
 *   GET  /api/notifications?page=1&pageSize=20&filter=unread
 *        → { items, total, page, pageSize, unreadCount }
 *   GET  /api/notifications/unread-count → { unreadCount }
 *   POST /api/notifications/read { ids: string[] } | { all: true }
 *        → { updated, unreadCount }
 * Пользователь видит и отмечает только свои уведомления. Флаг модуля —
 * `notifications`; same-origin и ограничение частоты мутаций — в `proxy.ts`.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { requireCapability } from "@/lib/route-guards"
import type { FeedItem, FeedStore } from "./feed"
import { isSafeInternalLink } from "./links"

type Env = NodeJS.ProcessEnv | Record<string, string | undefined>

export type FeedUser = { id: string; role: string }

export type FeedHandlerDeps = {
  env?: Env
  getUser: (request: Request) => Promise<FeedUser | null>
  store: () => FeedStore
  /** Повторная проверка Origin для POST (основная — в `proxy.ts`); бросает при чужом источнике. */
  requireSameOrigin?: (request: Request) => void
  clock?: () => Date
}

const noStore = { "Cache-Control": "no-store" }
const DEFAULT_PAGE_SIZE = 20
const MAX_PAGE_SIZE = 100

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  filter: z.enum(["all", "unread", "read"]).default("all"),
})

const markReadSchema = z.union([
  z.object({ all: z.literal(true) }).strict(),
  z.object({ ids: z.array(z.string().trim().min(1).max(191)).min(1).max(MAX_PAGE_SIZE) }).strict(),
])

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: noStore })
}

function failure(status: number, code: string, error: string) {
  return json({ error, code }, status)
}

export function serializeFeedItem(item: FeedItem) {
  return {
    id: item.id,
    type: item.eventType,
    title: item.title,
    body: item.body,
    link: item.link && isSafeInternalLink(item.link) ? item.link : null,
    createdAt: item.createdAt.toISOString(),
    readAt: item.readAt ? item.readAt.toISOString() : null,
    read: item.isRead,
  }
}

export type SerializedFeedItem = ReturnType<typeof serializeFeedItem>

export function createFeedHandlers(deps: FeedHandlerDeps) {
  const clock = deps.clock ?? (() => new Date())

  async function authorize(request: Request): Promise<FeedUser | Response> {
    const disabled = requireCapability("notifications", deps.env)
    if (disabled) return disabled
    const user = await deps.getUser(request)
    if (!user) return failure(401, "UNAUTHORIZED", "Требуется вход в личный кабинет.")
    return user
  }

  async function list(request: Request): Promise<Response> {
    const user = await authorize(request)
    if (user instanceof Response) return user
    const params = Object.fromEntries(new URL(request.url).searchParams)
    const query = listQuerySchema.safeParse(params)
    if (!query.success) return failure(400, "VALIDATION_ERROR", "Некорректные параметры списка уведомлений.")
    const { page, pageSize, filter } = query.data
    const store = deps.store()
    const [{ items, total }, unreadCount] = await Promise.all([
      store.list(user.id, {
        unreadOnly: filter === "unread",
        readOnly: filter === "read",
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      store.countUnread(user.id),
    ])
    return json({ items: items.map(serializeFeedItem), total, page, pageSize, unreadCount })
  }

  async function unreadCount(request: Request): Promise<Response> {
    const user = await authorize(request)
    if (user instanceof Response) return user
    return json({ unreadCount: await deps.store().countUnread(user.id) })
  }

  async function markRead(request: Request): Promise<Response> {
    const user = await authorize(request)
    if (user instanceof Response) return user
    try {
      deps.requireSameOrigin?.(request)
    } catch {
      return failure(403, "FORBIDDEN_ORIGIN", "Запрос отклонён: откройте личный кабинет и повторите.")
    }
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return failure(400, "VALIDATION_ERROR", "Ожидается JSON: { ids: [...] } или { all: true }.")
    }
    const parsed = markReadSchema.safeParse(body)
    if (!parsed.success) return failure(400, "VALIDATION_ERROR", "Ожидается { ids: [...] } (до 100) или { all: true }.")
    const store = deps.store()
    const target = "all" in parsed.data ? { all: true as const } : { ids: [...new Set(parsed.data.ids)] }
    const updated = await store.markRead(user.id, target, clock())
    return json({ updated, unreadCount: await store.countUnread(user.id) })
  }

  return { list, unreadCount, markRead }
}
