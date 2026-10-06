/**
 * Админка правил уведомлений (ТЗ 3.3.2): для каждого события — получатели по
 * ролям и связям с объектом, каналы и текст. Нет сохранённого правила —
 * действуют значения по умолчанию из `events.ts`.
 *
 *   GET    /api/admin/notification-rules              → { rules, audiences, channels }
 *   PUT    /api/admin/notification-rules/{eventType}  { enabled, audiences, channels, titleTemplate, bodyTemplate }
 *   DELETE /api/admin/notification-rules/{eventType}  → сброс к значениям по умолчанию
 *
 * Только ADMIN, за флагом `notifications`. Лента (`IN_APP`) включена всегда.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { requireCapability } from "@/lib/route-guards"
import {
  AUDIENCE_LABELS,
  CHANNEL_LABELS,
  EVENT_DEFINITIONS,
  isNotificationEventType,
  NOTIFICATION_AUDIENCES,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_EVENT_TYPES,
  type NotificationEventType,
} from "./events"
import { silentLog, type NotificationLogger } from "./log"
import { effectiveRule, type StoredRule } from "./rules"
import { BODY_MAX_LENGTH, TITLE_MAX_LENGTH, validateTemplate } from "./templates"

type Env = NodeJS.ProcessEnv | Record<string, string | undefined>

export type RuleAdmin = { id: string; role: string }

export type StoredRuleRow = StoredRule & { eventType: string; updatedAt: Date; updatedById: string | null }

export interface RuleAdminStore {
  list(): Promise<StoredRuleRow[]>
  /** Сохраняет правило и запись журнала действий в одной транзакции. */
  upsert(eventType: NotificationEventType, rule: StoredRule, updatedById: string): Promise<StoredRuleRow>
  /** true — правило было и удалено; удаление тоже пишется в журнал. */
  remove(eventType: NotificationEventType, actorId: string): Promise<boolean>
}

export type RuleHandlerDeps = {
  env?: Env
  getUser: (request: Request) => Promise<RuleAdmin | null>
  store: () => RuleAdminStore
  requireSameOrigin?: (request: Request) => void
  logger?: NotificationLogger
}

type RouteContext = { params: Promise<{ eventType: string }> }

const noStore = { "Cache-Control": "no-store" }

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: noStore })
}

function failure(status: number, code: string, error: string, extra: Record<string, unknown> = {}) {
  return json({ error, code, ...extra }, status)
}

const ruleSchema = z
  .object({
    enabled: z.boolean(),
    audiences: z.array(z.enum(NOTIFICATION_AUDIENCES)).max(NOTIFICATION_AUDIENCES.length),
    channels: z.array(z.enum(NOTIFICATION_CHANNELS)).max(NOTIFICATION_CHANNELS.length),
    titleTemplate: z.string().trim().max(TITLE_MAX_LENGTH).nullable(),
    bodyTemplate: z.string().trim().max(BODY_MAX_LENGTH).nullable(),
  })
  .strict()

export function serializeRule(eventType: NotificationEventType, stored: StoredRuleRow | null) {
  const definition = EVENT_DEFINITIONS[eventType]
  const rule = effectiveRule(eventType, stored)
  return {
    eventType,
    label: definition.label,
    tz: definition.tz,
    group: definition.group,
    variables: definition.variables,
    enabled: rule.enabled,
    audiences: rule.audiences,
    channels: rule.channels,
    title: rule.title,
    body: rule.body,
    customized: rule.customized,
    updatedAt: stored ? stored.updatedAt.toISOString() : null,
    defaults: {
      enabled: definition.defaults.enabled,
      audiences: definition.defaults.audiences,
      channels: effectiveRule(eventType, null).channels,
      title: definition.defaults.title,
      body: definition.defaults.body,
    },
  }
}

export type SerializedRule = ReturnType<typeof serializeRule>

export function createRuleHandlers(deps: RuleHandlerDeps) {
  const log = deps.logger ?? silentLog

  async function authorize(request: Request, mutation: boolean): Promise<RuleAdmin | Response> {
    const disabled = requireCapability("notifications", deps.env)
    if (disabled) return disabled
    const user = await deps.getUser(request)
    if (!user) return failure(401, "UNAUTHORIZED", "Требуется вход в личный кабинет.")
    if (user.role !== "ADMIN") return failure(403, "FORBIDDEN", "Правила уведомлений настраивает администратор.")
    if (mutation) {
      try {
        deps.requireSameOrigin?.(request)
      } catch {
        return failure(403, "FORBIDDEN_ORIGIN", "Запрос отклонён: откройте личный кабинет и повторите.")
      }
    }
    return user
  }

  async function eventTypeFrom(context: RouteContext): Promise<NotificationEventType | null> {
    const { eventType } = await context.params
    return isNotificationEventType(eventType) ? eventType : null
  }

  async function list(request: Request): Promise<Response> {
    const user = await authorize(request, false)
    if (user instanceof Response) return user
    const stored = new Map((await deps.store().list()).map((row) => [row.eventType, row]))
    return json({
      rules: NOTIFICATION_EVENT_TYPES.map((type) => serializeRule(type, stored.get(type) ?? null)),
      audiences: NOTIFICATION_AUDIENCES.map((key) => ({ key, label: AUDIENCE_LABELS[key] })),
      channels: NOTIFICATION_CHANNELS.map((key) => ({ key, label: CHANNEL_LABELS[key] })),
    })
  }

  async function update(request: Request, context: RouteContext): Promise<Response> {
    const user = await authorize(request, true)
    if (user instanceof Response) return user
    const eventType = await eventTypeFrom(context)
    if (!eventType) return failure(404, "NOT_FOUND", "Такого события нет.")
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return failure(400, "VALIDATION_ERROR", "Ожидается JSON с правилом события.")
    }
    const parsed = ruleSchema.safeParse(body)
    if (!parsed.success) return failure(400, "VALIDATION_ERROR", "Проверьте получателей, каналы и длину текста.")
    const variables = EVENT_DEFINITIONS[eventType].variables
    for (const [field, template] of [
      ["titleTemplate", parsed.data.titleTemplate],
      ["bodyTemplate", parsed.data.bodyTemplate],
    ] as const) {
      const problem = template ? validateTemplate(template, variables) : null
      if (problem) return failure(400, "TEMPLATE_INVALID", problem, { field })
    }
    if (parsed.data.enabled && parsed.data.audiences.length === 0) {
      return failure(400, "VALIDATION_ERROR", "Укажите хотя бы одну группу получателей или выключите событие.")
    }
    const rule: StoredRule = {
      enabled: parsed.data.enabled,
      audiences: [...new Set(parsed.data.audiences)],
      channels: [...new Set<string>(["IN_APP", ...parsed.data.channels])],
      titleTemplate: parsed.data.titleTemplate || null,
      bodyTemplate: parsed.data.bodyTemplate || null,
    }
    const saved = await deps.store().upsert(eventType, rule, user.id)
    log.info("rules.updated", { eventType, userId: user.id, enabled: rule.enabled })
    return json({ rule: serializeRule(eventType, saved) })
  }

  async function reset(request: Request, context: RouteContext): Promise<Response> {
    const user = await authorize(request, true)
    if (user instanceof Response) return user
    const eventType = await eventTypeFrom(context)
    if (!eventType) return failure(404, "NOT_FOUND", "Такого события нет.")
    const removed = await deps.store().remove(eventType, user.id)
    if (removed) log.info("rules.reset", { eventType, userId: user.id })
    return json({ rule: serializeRule(eventType, null) })
  }

  return { list, update, reset }
}
