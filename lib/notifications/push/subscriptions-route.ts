/**
 * API подписки на веб-уведомления (ТЗ 3.3.4):
 *   GET  /api/push/config      → { enabled, publicKey }
 *   POST /api/push/subscribe   { endpoint, keys: { p256dh, auth } } → { subscribed: true }
 *   POST /api/push/unsubscribe { endpoint } → { unsubscribed: boolean }
 * Подписка создаётся только по явному действию пользователя в кабинете и
 * привязывается к текущему сеансу: после выхода или блокировки push не приходят.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { requireCapability } from "@/lib/route-guards"
import { silentLog, type NotificationLogger } from "../log"

type Env = NodeJS.ProcessEnv | Record<string, string | undefined>

export type PushSession = { userId: string; sessionId: string }

export type NewSubscription = {
  userId: string
  sessionId: string
  endpoint: string
  p256dh: string
  auth: string
  userAgent: string | null
}

export interface SubscriptionStore {
  /** Создаёт или перепривязывает подписку по endpoint к пользователю и сеансу; снимает отзыв. */
  upsert(subscription: NewSubscription, now: Date): Promise<void>
  /** Оставляет не больше `keep` действующих подписок пользователя, отзывая самые старые. */
  trim(userId: string, keep: number, now: Date): Promise<void>
  /** Отзывает подписку пользователя по endpoint; true — была действующая. */
  revokeByEndpoint(userId: string, endpoint: string, reason: string, now: Date): Promise<boolean>
}

export type SubscriptionHandlerDeps = {
  env?: Env
  getSession: (request: Request) => Promise<PushSession | null>
  store: () => SubscriptionStore
  publicKey: () => string | null
  requireSameOrigin?: (request: Request) => void
  clock?: () => Date
  logger?: NotificationLogger
  maxPerUser: number
}

const noStore = { "Cache-Control": "no-store" }

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: noStore })
}

function failure(status: number, code: string, error: string) {
  return json({ error, code }, status)
}

const base64url = z.string().regex(/^[A-Za-z0-9_-]+={0,2}$/)

/** Только https-адреса push-сервисов; без логина и пароля в URL. */
const endpointSchema = z
  .string()
  .max(1000)
  .url()
  .refine((value) => {
    const url = new URL(value)
    return url.protocol === "https:" && !url.username && !url.password
  }, "Ожидается https-адрес push-сервиса")

const subscribeSchema = z
  .object({
    endpoint: endpointSchema,
    expirationTime: z.number().nullable().optional(),
    keys: z.object({ p256dh: base64url.min(80).max(120), auth: base64url.min(16).max(40) }).strict(),
  })
  .strict()

const unsubscribeSchema = z.object({ endpoint: endpointSchema }).strict()

export function createSubscriptionHandlers(deps: SubscriptionHandlerDeps) {
  const clock = deps.clock ?? (() => new Date())
  const log = deps.logger ?? silentLog

  async function authorize(request: Request, mutation: boolean): Promise<PushSession | Response> {
    const disabled = requireCapability("notifications", deps.env)
    if (disabled) return disabled
    const session = await deps.getSession(request)
    if (!session) return failure(401, "UNAUTHORIZED", "Требуется вход в личный кабинет.")
    if (mutation) {
      try {
        deps.requireSameOrigin?.(request)
      } catch {
        return failure(403, "FORBIDDEN_ORIGIN", "Запрос отклонён: откройте личный кабинет и повторите.")
      }
    }
    return session
  }

  async function readJson(request: Request): Promise<unknown> {
    try {
      return await request.json()
    } catch {
      return undefined
    }
  }

  async function config(request: Request): Promise<Response> {
    const session = await authorize(request, false)
    if (session instanceof Response) return session
    const publicKey = deps.publicKey()
    return json({ enabled: publicKey !== null, publicKey })
  }

  async function subscribe(request: Request): Promise<Response> {
    const session = await authorize(request, true)
    if (session instanceof Response) return session
    if (deps.publicKey() === null) {
      return failure(503, "PUSH_NOT_CONFIGURED", "Веб-уведомления пока не настроены. Уведомления приходят в ленту и на почту.")
    }
    const parsed = subscribeSchema.safeParse(await readJson(request))
    if (!parsed.success) return failure(400, "VALIDATION_ERROR", "Некорректная подписка браузера.")
    const now = clock()
    const userAgent = request.headers.get("user-agent")?.slice(0, 300) ?? null
    const store = deps.store()
    await store.upsert(
      {
        userId: session.userId,
        sessionId: session.sessionId,
        endpoint: parsed.data.endpoint,
        p256dh: parsed.data.keys.p256dh,
        auth: parsed.data.keys.auth,
        userAgent,
      },
      now,
    )
    await store.trim(session.userId, deps.maxPerUser, now)
    log.info("push.subscribed", { userId: session.userId })
    return json({ subscribed: true })
  }

  async function unsubscribe(request: Request): Promise<Response> {
    const session = await authorize(request, true)
    if (session instanceof Response) return session
    const parsed = unsubscribeSchema.safeParse(await readJson(request))
    if (!parsed.success) return failure(400, "VALIDATION_ERROR", "Некорректный запрос отписки.")
    const unsubscribed = await deps.store().revokeByEndpoint(session.userId, parsed.data.endpoint, "USER_UNSUBSCRIBED", clock())
    if (unsubscribed) log.info("push.unsubscribed", { userId: session.userId })
    return json({ unsubscribed })
  }

  return { config, subscribe, unsubscribe }
}
