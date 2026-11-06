import { getRequestStatusLabel } from "@/lib/labels"
import { PAID_WORK_STATUS_LABELS, type PaidWorkStatusValue } from "@/lib/paid-works/status"
import { formatDateTime } from "./tasks"

/**
 * История задания для исполнителя (ТЗ 3.2.2): события RequestEvent платформы и комментарии Этапа 1.
 * Просмотр карточки — отдельная строка «Просмотрено», принятие — своя строка «Принято исполнителем».
 * Чистые функции: данные читает lib/employee/queries.ts.
 */

export type HistoryEvent = {
  id: string
  actorId: string | null
  action: string
  toStatus: string | null
  payload: unknown
  idempotencyKey: string | null
  createdAt: Date
  actorName: string
}

export type HistoryComment = { id: string; author: string; text: string; at: Date }

export type HistoryItem = {
  id: string
  at: Date
  kind: "created" | "view" | "event" | "comment"
  /** Действие RequestEvent ("assign", "accept", "complete"…), "created" или "comment" — для e2e (data-action). */
  action: string
  title: string
  detail: string | null
  actor: string | null
}

export type Acceptance = "ACCEPTED" | "ABSENT" | "REFUSED"

function read(payload: unknown, key: string): string | null {
  if (!payload || typeof payload !== "object") return null
  const value = (payload as Record<string, unknown>)[key]
  return typeof value === "string" && value.trim() ? value.trim() : null
}

function readAcceptance(payload: unknown): Acceptance | null {
  const value = read(payload, "acceptance")
  return value === "ACCEPTED" || value === "ABSENT" || value === "REFUSED" ? value : null
}

function acceptedAtText(payload: unknown): string | null {
  const value = read(payload, "acceptedAt")
  if (!value || Number.isNaN(Date.parse(value))) return null
  return formatDateTime(new Date(value))
}

/** Строка о приёмке для истории и блока «Результат» (ТЗ 3.2.5). */
export function acceptanceText(payload: unknown): string | null {
  switch (readAcceptance(payload)) {
    case "ACCEPTED": {
      const when = acceptedAtText(payload)
      const name = read(payload, "acceptedByName") ?? "представитель на объекте"
      return when ? `Принял(а): ${name}, ${when}` : `Принял(а): ${name}`
    }
    case "ABSENT":
      return `Принимающего не было на месте: ${read(payload, "acceptanceReason") ?? "причина не указана"}`
    case "REFUSED":
      return `Отказ от приёмки: ${read(payload, "acceptanceReason") ?? "причина не указана"}`
    default:
      return null
  }
}

const TITLES: Record<string, string> = {
  accept: "Принято исполнителем",
  start: "Работы начаты",
  submit_for_approval: "Передано на согласование",
  approve: "Согласовано, задание снова у исполнителя",
  decline_approval: "Согласование завершено отказом, задание снова у исполнителя",
  pause: "Приостановлено",
  resume: "Работы возобновлены",
  complete: "Выполнено",
  return_for_rework: "Возвращено на доработку",
  cancel: "Отменено",
  reject: "Отклонено",
  reopen: "Открыто снова",
}

function describe(event: HistoryEvent, names: Record<string, string>, selfId: string | null): Pick<HistoryItem, "kind" | "title" | "detail"> | null {
  const reason = read(event.payload, "reason")
  const comment = read(event.payload, "comment")
  if (event.action === "view") return { kind: "view", title: "Просмотрено исполнителем", detail: null }
  if (event.action === "assign") {
    const assignee = read(event.payload, "assigneeId")
    const reassigned = Boolean(read(event.payload, "previousAssigneeId"))
    const why = reason ? `Причина: ${reason}` : null
    if (assignee && assignee === selfId) return { kind: "event", title: reassigned ? "Передано вам" : "Назначено вам", detail: why }
    const name = assignee ? (names[assignee] ?? "сотрудник УК") : null
    return {
      kind: "event",
      title: reassigned ? "Передано другому исполнителю" : "Назначен исполнитель",
      detail: [name, why].filter(Boolean).join(". ") || null,
    }
  }
  if (event.action === "legacy_status") {
    return { kind: "event", title: event.toStatus ? `Статус изменён: ${getRequestStatusLabel(event.toStatus)}` : "Статус изменён", detail: null }
  }
  if (event.action.startsWith("paid_work.")) {
    const status = read(event.payload, "paidWorkStatusTo") as PaidWorkStatusValue | null
    const label = status && Object.hasOwn(PAID_WORK_STATUS_LABELS, status) ? PAID_WORK_STATUS_LABELS[status] : null
    return { kind: "event", title: label ? `Платные работы: ${label.toLowerCase()}` : "Платные работы", detail: null }
  }
  const title = TITLES[event.action]
  if (!title) return null
  if (event.action === "complete") return { kind: "event", title, detail: [acceptanceText(event.payload), comment].filter(Boolean).join(". ") || null }
  if (event.action === "submit_for_approval") return { kind: "event", title, detail: comment }
  return { kind: "event", title, detail: reason ?? comment }
}

/**
 * Лента истории по возрастанию времени: создание, события платформы и комментарии. Свои действия
 * исполнитель видит как «Вы»: имя исполнителя на карточке не выводится (контакт — отдельно, ТЗ 3.2.1).
 */
export function buildHistory(input: {
  createdAt: Date
  events: readonly HistoryEvent[]
  comments: readonly HistoryComment[]
  names?: Record<string, string>
  selfId?: string | null
}): HistoryItem[] {
  const names = input.names ?? {}
  const selfId = input.selfId ?? null
  const items: HistoryItem[] = [{ id: "created", at: input.createdAt, kind: "created", action: "created", title: "Заявка создана", detail: null, actor: null }]
  for (const event of input.events) {
    const described = describe(event, names, selfId)
    const actor = selfId && event.actorId === selfId ? "Вы" : event.actorName || null
    if (described) items.push({ id: event.id, at: event.createdAt, action: event.action, actor, ...described })
  }
  for (const comment of input.comments) {
    items.push({ id: `comment-${comment.id}`, at: comment.at, kind: "comment", action: "comment", title: "Комментарий", detail: comment.text, actor: comment.author || null })
  }
  return items.sort((a, b) => a.at.getTime() - b.at.getTime())
}

export type TaskResult = {
  acceptance: Acceptance | null
  text: string | null
  comment: string | null
  completedAt: Date
  signatureUrl: string | null
}

/**
 * Итог последнего завершения (ТЗ 3.2.5): приёмка, комментарий и подпись, привязанная к этому событию
 * complete ключом идемпотентности (RequestPhoto.completionKey).
 */
export function lastResult(events: readonly HistoryEvent[], signatures: ReadonlyArray<{ url: string; completionKey: string | null }>): TaskResult | null {
  const complete = [...events].reverse().find((event) => event.action === "complete")
  if (!complete) return null
  const signature = complete.idempotencyKey ? signatures.find((item) => item.completionKey === complete.idempotencyKey) : undefined
  return {
    acceptance: readAcceptance(complete.payload),
    text: acceptanceText(complete.payload),
    comment: read(complete.payload, "comment"),
    completedAt: complete.createdAt,
    signatureUrl: signature?.url ?? null,
  }
}

/** Причина последнего возврата на доработку. */
export function lastReturnReason(events: readonly HistoryEvent[]): string | null {
  const returned = [...events].reverse().find((event) => event.action === "return_for_rework")
  return returned ? read(returned.payload, "reason") : null
}

/**
 * Причина возврата над карточкой: видна, пока задание на доработке, — от возврата до следующего
 * завершения, в том числе после «Начать работу» и у нового исполнителя (ТЗ 3.2.2).
 */
export function activeReturnReason(events: readonly HistoryEvent[], status: string): string | null {
  return activeReturn(events, status)?.reason ?? null
}

/** Действующий возврат: причина и время (с него считаются новые фото «после», решение PM 06.11). */
export function activeReturn(events: readonly HistoryEvent[], status: string): { reason: string | null; at: Date } | null {
  if (status === "DONE") return null
  const last = [...events].reverse().find((event) => event.action === "return_for_rework" || event.action === "complete")
  return last?.action === "return_for_rework" ? { reason: read(last.payload, "reason"), at: last.createdAt } : null
}
