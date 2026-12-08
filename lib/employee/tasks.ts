/**
 * Кабинет сотрудника (ТЗ 3.2.1): список назначенных заданий, фильтры по состоянию и сроку.
 * Чистые функции без доступа к БД — их проверяют tests/employee-tasks.test.ts.
 *
 * Статусы — строки, а не enum Prisma: в main сейчас NEW, IN_PROGRESS, DONE, CLARIFICATION,
 * REJECTED, а машина состояний чата 1 добавит ASSIGNED, ACCEPTED, ON_APPROVAL, PAUSED,
 * RETURNED, CANCELLED (interfaces/01-platform.md, раздел 7). Кабинет понимает оба набора.
 */

export const EMPLOYEE_TIME_ZONE = "Asia/Novosibirsk"

/** Роли, которым открыт кабинет (совпадает с lib/surface/modules/employee.ts). */
export const EMPLOYEE_CABINET_ROLES = ["EMPLOYEE", "DEPT_HEAD"] as const
export type EmployeeCabinetRole = (typeof EMPLOYEE_CABINET_ROLES)[number]

export function canUseEmployeeCabinet(role: string | null | undefined): role is EmployeeCabinetRole {
  return EMPLOYEE_CABINET_ROLES.includes(role as EmployeeCabinetRole)
}

export type TaskStage = "new" | "accepted" | "progress" | "paused" | "approval" | "returned" | "done" | "closed"

const STAGE_BY_STATUS: Record<string, TaskStage> = {
  NEW: "new",
  ASSIGNED: "new",
  ACCEPTED: "accepted",
  IN_PROGRESS: "progress",
  PAUSED: "paused",
  CLARIFICATION: "paused",
  ON_APPROVAL: "approval",
  RETURNED: "returned",
  DONE: "done",
  CANCELLED: "closed",
  REJECTED: "closed",
}

const STAGE_LABELS: Record<TaskStage, string> = {
  new: "Назначена",
  accepted: "Принята",
  progress: "В работе",
  paused: "Приостановлена",
  approval: "На согласовании",
  returned: "На доработке",
  done: "Выполнена",
  closed: "Закрыта",
}

const STATUS_LABELS: Record<string, string> = {
  NEW: "Новая",
  CLARIFICATION: "Уточнение",
  CANCELLED: "Отменена",
  REJECTED: "Отклонена",
}

export function taskStage(status: string): TaskStage {
  return STAGE_BY_STATUS[status.toUpperCase()] ?? "new"
}

export function taskStatusLabel(status: string): string {
  return STATUS_LABELS[status.toUpperCase()] ?? STAGE_LABELS[taskStage(status)]
}

export function isActiveStage(stage: TaskStage): boolean {
  return stage !== "done" && stage !== "closed"
}

export const STATE_FILTERS = [
  { key: "active", label: "Активные" },
  { key: "new", label: "Новые" },
  { key: "accepted", label: "Принятые" },
  { key: "progress", label: "В работе" },
  { key: "paused", label: "Приостановлены" },
  { key: "approval", label: "На согласовании" },
  { key: "done", label: "Выполнены" },
] as const
export type StateFilter = (typeof STATE_FILTERS)[number]["key"]

export const DUE_FILTERS = [
  { key: "any", label: "Все" },
  { key: "overdue", label: "Просрочено" },
  { key: "today", label: "Сегодня" },
  { key: "tomorrow", label: "Завтра" },
] as const
export type DueFilter = (typeof DUE_FILTERS)[number]["key"]

export type TaskFilters = { state: StateFilter; due: DueFilter }

function pick<T extends string>(value: unknown, allowed: readonly { key: T }[], fallback: T): T {
  const raw = Array.isArray(value) ? value[0] : value
  return allowed.some((item) => item.key === raw) ? (raw as T) : fallback
}

export function parseTaskFilters(params: Record<string, string | string[] | undefined>): TaskFilters {
  return {
    state: pick(params.state, STATE_FILTERS, "active"),
    due: pick(params.due, DUE_FILTERS, "any"),
  }
}

export function filtersQuery(filters: TaskFilters): string {
  const query = new URLSearchParams()
  if (filters.state !== "active") query.set("state", filters.state)
  if (filters.due !== "any") query.set("due", filters.due)
  const text = query.toString()
  return text ? `?${text}` : ""
}

/** Календарный день в часовом поясе УК: "2026-10-06". */
export function localDay(date: Date, timeZone = EMPLOYEE_TIME_ZONE): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date)
}

function dayAfter(day: string): string {
  const next = new Date(`${day}T12:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  return next.toISOString().slice(0, 10)
}

export type DueState = "overdue" | "today" | "tomorrow" | "later" | "none"

export function dueState(deadline: Date | null, now: Date, active = true): DueState {
  if (!deadline || !active) return "none"
  if (deadline.getTime() < now.getTime()) return "overdue"
  const today = localDay(now)
  const day = localDay(deadline)
  if (day === today) return "today"
  if (day === dayAfter(today)) return "tomorrow"
  return "later"
}

import { formatRequestNumberValue } from "@/lib/requests/number"

export type TaskListItem = {
  id: string
  number: number | string
  subject: string
  status: string
  priority: string
  deadline: Date | null
  createdAt: Date
}

function matchesState(stage: TaskStage, state: StateFilter): boolean {
  if (state === "active") return isActiveStage(stage)
  return stage === state
}

function matchesDue(task: TaskListItem, due: DueFilter, now: Date): boolean {
  if (due === "any") return true
  return dueState(task.deadline, now, isActiveStage(taskStage(task.status))) === due
}

/** Сначала просроченные, затем по ближайшему сроку; задания без срока — в конце. */
export function sortTasks<T extends TaskListItem>(tasks: T[]): T[] {
  return [...tasks].sort((a, b) => {
    const aActive = isActiveStage(taskStage(a.status))
    const bActive = isActiveStage(taskStage(b.status))
    if (aActive !== bActive) return aActive ? -1 : 1
    if (!aActive) return b.createdAt.getTime() - a.createdAt.getTime()
    const aTime = a.deadline?.getTime() ?? Number.POSITIVE_INFINITY
    const bTime = b.deadline?.getTime() ?? Number.POSITIVE_INFINITY
    if (aTime !== bTime) return aTime - bTime
    return a.createdAt.getTime() - b.createdAt.getTime()
  })
}

export function filterTasks<T extends TaskListItem>(tasks: T[], filters: TaskFilters, now: Date): T[] {
  return sortTasks(
    tasks.filter((task) => matchesState(taskStage(task.status), filters.state) && matchesDue(task, filters.due, now)),
  )
}

export type TaskCounts = { active: number; overdue: number; fresh: number } & Record<StateFilter, number>

export function countTasks(tasks: TaskListItem[], now: Date): TaskCounts {
  const counts = Object.fromEntries(STATE_FILTERS.map((item) => [item.key, 0])) as Record<StateFilter, number>
  let overdue = 0
  for (const task of tasks) {
    const stage = taskStage(task.status)
    for (const item of STATE_FILTERS) {
      if (matchesState(stage, item.key)) counts[item.key] += 1
    }
    if (dueState(task.deadline, now, isActiveStage(stage)) === "overdue") overdue += 1
  }
  return { ...counts, overdue, fresh: counts.new }
}

/** Порядковый номер заявки для сотрудника («1024»), с резервом на последние 6 символов id. */
export function taskNumber(source: number | string | null | undefined, fallbackId?: string | null): string {
  return formatRequestNumberValue(source, fallbackId)
}

function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return one
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few
  return many
}

function spanText(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60000))
  if (minutes < 60) return `${minutes} мин`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours < 24) return rest ? `${hours} ч ${rest} мин` : `${hours} ч`
  const days = Math.floor(hours / 24)
  return `${days} ${plural(days, "день", "дня", "дней")}`
}

function timeText(date: Date): string {
  return new Intl.DateTimeFormat("ru-RU", { timeZone: EMPLOYEE_TIME_ZONE, hour: "2-digit", minute: "2-digit" }).format(date)
}

function dateText(date: Date): string {
  return new Intl.DateTimeFormat("ru-RU", { timeZone: EMPLOYEE_TIME_ZONE, day: "numeric", month: "long" }).format(date)
}

export function dueText(deadline: Date | null, now: Date, active = true): string {
  if (!deadline) return "Срок не указан"
  switch (dueState(deadline, now, active)) {
    case "overdue":
      return `просрочено на ${spanText(now.getTime() - deadline.getTime())}`
    case "today":
      return `сегодня до ${timeText(deadline)}`
    case "tomorrow":
      return `завтра до ${timeText(deadline)}`
    default:
      return `до ${dateText(deadline)}, ${timeText(deadline)}`
  }
}

export function formatDateTime(date: Date): string {
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: EMPLOYEE_TIME_ZONE,
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)
}

export function formatToday(now: Date): string {
  const text = new Intl.DateTimeFormat("ru-RU", { timeZone: EMPLOYEE_TIME_ZONE, weekday: "long", day: "numeric", month: "long" }).format(now)
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function pluralTasks(n: number, one: string, few: string, many: string): string {
  return `${n} ${plural(n, one, few, many)}`
}
