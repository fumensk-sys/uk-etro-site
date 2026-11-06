/**
 * Доступность помещений (ТЗ 3.7): публичная видимость, правило показа сайта, состояние
 * «Скоро освободится» и решение об автоматическом открытии. Чистые функции без Prisma:
 * их используют каталог, API администратора и задача планировщика.
 *
 * Фактическая занятость — Premise.status (FREE, OCCUPIED, MAINTENANCE). «Скоро
 * освободится» не хранится отдельно: это занятое (или на ремонте) помещение с будущей
 * подтверждённой датой готовности или плановой датой освобождения.
 */

import { CUSTOMER_TIME_ZONE, formatDateRu, toIsoDate, todayIn, type IsoDate } from "@/lib/billing/period"

export const DISPLAY_RULES = ["ALL", "FREE_ONLY", "MANUAL"] as const
export type DisplayRule = (typeof DISPLAY_RULES)[number]
/** Без настройки сайт показывает всё, как в Этапе 1. */
export const DEFAULT_DISPLAY_RULE: DisplayRule = "ALL"

export const DISPLAY_RULE_LABELS: Record<DisplayRule, string> = {
  ALL: "Все разрешённые помещения с указанием состояния",
  FREE_ONLY: "Только свободные",
  MANUAL: "Только выбранные вручную",
}

export const VISIBILITIES = ["AUTO", "SHOWN", "HIDDEN"] as const
export type Visibility = (typeof VISIBILITIES)[number]

export const VISIBILITY_LABELS: Record<Visibility, string> = {
  AUTO: "По правилу сайта",
  SHOWN: "Выбрано для показа",
  HIDDEN: "Скрыто с сайта",
}

export type Occupancy = "FREE" | "OCCUPIED" | "MAINTENANCE"

export const OCCUPANCY_LABELS: Record<Occupancy, string> = {
  FREE: "Свободно",
  OCCUPIED: "Занято",
  MAINTENANCE: "На ремонте",
}

export type AvailabilityFields = {
  status: Occupancy
  visibility: Visibility
  plannedVacateAt: IsoDate | null
  readyAt: IsoDate | null
  autoPublish: boolean
}

/** Показывается ли помещение в публичной выдаче при этом правиле (архив и запреты — отдельно). */
export function isListed(premise: Pick<AvailabilityFields, "status" | "visibility">, rule: DisplayRule): boolean {
  if (premise.visibility === "HIDDEN") return false
  if (rule === "MANUAL") return premise.visibility === "SHOWN"
  if (rule === "FREE_ONLY") return premise.status === "FREE"
  return true
}

export type PublicStatus = "free" | "soon" | "occupied" | "maintenance"

/**
 * Состояние для витрины. Дата «Скоро освободится» — подтверждённая дата готовности, а без
 * неё — плановая дата освобождения; прошедшая дата не показывается (решение по помещению
 * ждёт администратора). Арендатор и условия договора наружу не попадают.
 */
export function publicAvailability(
  premise: Pick<AvailabilityFields, "status" | "plannedVacateAt" | "readyAt">,
  today: IsoDate,
): { status: PublicStatus; availableFrom: IsoDate | null } {
  if (premise.status === "FREE") return { status: "free", availableFrom: null }
  const date = premise.readyAt ?? premise.plannedVacateAt
  if (date && date >= today) return { status: "soon", availableFrom: date }
  return { status: premise.status === "MAINTENANCE" ? "maintenance" : "occupied", availableFrom: null }
}

export type ReminderReason = "not_confirmed" | "lease_extended" | "publication_forbidden"

export const REMINDER_REASON_LABELS: Record<ReminderReason, string> = {
  not_confirmed: "Освобождение не подтверждено",
  lease_extended: "Аренда продлена",
  publication_forbidden: "Автопубликация не разрешена",
}

export type LeaseContract = { status: string; endDate: IsoDate | null }

/** Договор для решения: дата окончания хранится моментом времени — берём дату Заказчика. */
export function leaseContract(contract: { status: string; endDate: Date | null }): LeaseContract {
  return { status: contract.status, endDate: contract.endDate ? todayIn(CUSTOMER_TIME_ZONE, contract.endDate) : null }
}

export type AvailabilityDecision =
  | { kind: "none" }
  | { kind: "open"; readyAt: IsoDate }
  | { kind: "remind"; reason: ReminderReason; date: IsoDate }

/**
 * Что делать с помещением сегодня (ТЗ 3.7.3). Открывается только помещение с
 * подтверждённой датой готовности, которая наступила, при разрешённой автопубликации и без
 * действующего договора на эту дату. Окончание договора само по себе не открывает
 * помещение: без подтверждения после плановой даты администратор получает напоминание.
 */
export function availabilityDecision(
  premise: AvailabilityFields & { isArchived: boolean },
  contracts: LeaseContract[],
  today: IsoDate,
): AvailabilityDecision {
  if (premise.isArchived || premise.status === "FREE") return { kind: "none" }
  if (premise.readyAt) {
    if (premise.readyAt > today) return { kind: "none" }
    const readyAt = premise.readyAt
    const leased = contracts.some((contract) => contract.status === "ACTIVE" && (contract.endDate === null || contract.endDate >= readyAt))
    if (leased) return { kind: "remind", reason: "lease_extended", date: readyAt }
    if (!premise.autoPublish) return { kind: "remind", reason: "publication_forbidden", date: readyAt }
    return { kind: "open", readyAt }
  }
  if (premise.plannedVacateAt && premise.plannedVacateAt <= today) {
    return { kind: "remind", reason: "not_confirmed", date: premise.plannedVacateAt }
  }
  return { kind: "none" }
}

export type AutoOpenPreview =
  | { action: "open"; date: IsoDate; message: string }
  | { action: "blocked"; date: IsoDate; reason: ReminderReason; message: string }
  | { action: "none"; date: null; message: null }

/**
 * Что сделает задача автопубликации: решение на дату готовности (а без неё — на плановую
 * дату освобождения) или на сегодня, если дата уже наступила. Так сотрудник видит
 * продлённую аренду или запрет автопубликации до наступления даты.
 */
export function autoOpenPreview(
  premise: AvailabilityFields & { isArchived: boolean },
  contracts: LeaseContract[],
  today: IsoDate,
): AutoOpenPreview {
  const target = premise.readyAt ?? premise.plannedVacateAt
  if (premise.isArchived || premise.status === "FREE" || !target) return { action: "none", date: null, message: null }
  const on = target > today ? target : today
  const decision = availabilityDecision(premise, contracts, on)
  if (decision.kind === "open") {
    const message =
      decision.readyAt > today
        ? `Откроется автоматически ${formatDateRu(decision.readyAt)}: готовность подтверждена, автопубликация разрешена.`
        : "Откроется автоматически при ближайшей проверке: готовность подтверждена, автопубликация разрешена."
    return { action: "open", date: decision.readyAt, message }
  }
  if (decision.kind === "remind") {
    const hint: Record<ReminderReason, string> = {
      not_confirmed: "без подтверждения готовности помещение не откроется",
      lease_extended: "на дату готовности действует договор аренды",
      publication_forbidden: "помещение не откроется без разрешения автопубликации",
    }
    return {
      action: "blocked",
      date: decision.date,
      reason: decision.reason,
      message: `${REMINDER_REASON_LABELS[decision.reason]}: ${hint[decision.reason]}.`,
    }
  }
  return { action: "none", date: null, message: null }
}

/**
 * Ключ напоминания в помещении: одно напоминание на причину и дату. Изменение вводных
 * (занятость, плановая дата, автопубликация, подтверждение) сбрасывает ключ, и если помещение
 * по-прежнему не открывается, задача напомнит снова, даже по той же причине и дате.
 */
export function reminderKey(reason: ReminderReason, date: IsoDate): string {
  return `${reason}:${date}`
}

/**
 * Ключ напоминания, которое задача решила отправить, но уведомление не создано (уведомления
 * выключены или правило отключено): журнал уже записан, отправку задача повторит. `since` —
 * запуск, на котором принято решение: с ним повтор создаёт то же уведомление, а новое решение
 * после сброса ключа — новое.
 */
export function pendingReminderKey(key: string, since: string): string {
  return `pending:${key}@${since}`
}

/** Разбор ключа из pendingReminderKey; другой ключ — null. */
export function parsePendingReminder(value: string | null): { key: string; since: string } | null {
  if (!value?.startsWith("pending:")) return null
  const rest = value.slice("pending:".length)
  const at = rest.lastIndexOf("@")
  return at < 0 ? { key: rest, since: "" } : { key: rest.slice(0, at), since: rest.slice(at + 1) }
}

/**
 * Закрытый цикл готовности: плановая дата, подтверждение, разрешение автопубликации и ключ
 * напоминания относятся к одной аренде. Цикл закрывается, когда помещение освобождено
 * вручную, открыто задачей или сменился арендатор.
 */
export const READINESS_CYCLE_RESET = {
  plannedVacateAt: null,
  readyAt: null,
  readyConfirmedAt: null,
  readyConfirmedById: null,
  autoPublish: false,
  availabilityNoticeKey: null,
} as const

/** Есть ли у помещения незакрытый цикл готовности. */
export function hasReadinessCycle(premise: {
  plannedVacateAt: unknown
  readyAt: unknown
  autoPublish: boolean
  availabilityNoticeKey: string | null
}): boolean {
  return premise.plannedVacateAt != null || premise.readyAt != null || premise.autoPublish || premise.availabilityNoticeKey != null
}

/**
 * Смена арендатора вне раздела «Доступность» («Объекты», карточка пользователя). Другой
 * арендатор задаёт занятость, как в Этапе 1, и закрывает цикл готовности прежней аренды: иначе
 * задача автопубликации по датам прежней аренды отвязала бы нового арендатора и открыла
 * помещение. Без известного текущего арендатора цикл закрывается.
 * Тот же арендатор приходит при каждом сохранении формы. С модулем 3.7 занятость тогда не
 * меняется: её ведёт «Доступность» («На ремонте», «Занято» без арендатора). Без модуля, как в
 * Этапе 1, занятость выводится из арендатора.
 */
export function tenantChangeData(
  current: { tenantId: string | null } | undefined,
  tenantId: string | null,
  availabilityEnabled: boolean,
) {
  const status = tenantId ? ("OCCUPIED" as const) : ("FREE" as const)
  if (!current || current.tenantId !== tenantId) return { tenantId, status, ...READINESS_CYCLE_RESET }
  return availabilityEnabled ? { tenantId } : { tenantId, status }
}

/** Поля доступности помещения для журнала. */
export function availabilityAuditView(row: {
  status: string
  visibility: string
  plannedVacateAt: Date | null
  readyAt: Date | null
  autoPublish: boolean
  tenantId: string | null
}) {
  return {
    status: row.status,
    visibility: row.visibility,
    plannedVacateAt: row.plannedVacateAt ? toIsoDate(row.plannedVacateAt) : null,
    readyAt: row.readyAt ? toIsoDate(row.readyAt) : null,
    autoPublish: row.autoPublish,
    tenantId: row.tenantId,
  }
}

/**
 * Изменения при автоматическом открытии: помещение свободно, привязка арендатора снята
 * (в Этапе 1 «свободно» означает «без арендатора»), цикл готовности закрыт, помещение
 * открыто в выдаче. Видимость меняется, только если иначе помещение не попало бы на сайт:
 * скрытое начинает следовать правилу сайта, а при правиле «только выбранные» выбирается
 * для показа.
 */
export function openChanges(premise: Pick<AvailabilityFields, "visibility">, rule: DisplayRule) {
  const listedAs = (visibility: Visibility) => isListed({ status: "FREE", visibility }, rule)
  const visibility: Visibility = listedAs(premise.visibility) ? premise.visibility : listedAs("AUTO") ? "AUTO" : "SHOWN"
  return { status: "FREE" as const, tenantId: null, visibility, ...READINESS_CYCLE_RESET }
}

/** Состояние для внутренних сводок: скрытые помещения считаются наравне с остальными. */
export type InternalState = "FREE" | "SOON" | "OCCUPIED" | "MAINTENANCE"

export function internalState(
  premise: Pick<AvailabilityFields, "status" | "plannedVacateAt" | "readyAt">,
  today: IsoDate,
): InternalState {
  const { status } = publicAvailability(premise, today)
  if (status === "free") return "FREE"
  if (status === "soon") return "SOON"
  return premise.status === "MAINTENANCE" ? "MAINTENANCE" : "OCCUPIED"
}

export const INTERNAL_STATE_LABELS: Record<InternalState, string> = {
  FREE: "Свободно",
  SOON: "Скоро освободится",
  OCCUPIED: "Занято",
  MAINTENANCE: "На ремонте",
}
