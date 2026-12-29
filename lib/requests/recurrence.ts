/**
 * Повторяющиеся плановые задачи (isPlanned + recurrence; ТЗ 3.2, 3.3; решение PM 06.11, PR legacy-assign).
 *
 * Следующая итерация создаётся, когда очередная завершена (DONE), любым маршрутом: кабинет сотрудника,
 * старый экран /admin/requests, проверка планировщика. Ровно одна на завершённую задачу: уникальный
 * Request.recurrenceSourceId, поэтому повтор запроса, гонка и повторный запуск задания дубля не создают.
 *
 * Срок: «номинальная» дата (recurrenceNominalAt) + период в часовом поясе Заказчика с тем же временем суток.
 * Месяц: день якоря (recurrenceAnchorDay, день первой задачи), а если в месяце его нет (29–31) — правило
 * monthEndRule. Перенос на рабочий день (businessDayShift) двигает только срок; следующий период считается
 * от номинальной даты, поэтому сроки не «уползают». Настройки — SiteSetting «requests.recurrence»
 * (протокол настройки, ТЗ 1.3), по умолчанию CLAMP_TO_MONTH_END без переноса.
 */
import { TZDate } from "@date-fns/tz"
import { Prisma, type PrismaClient, type RequestRecurrence } from "@prisma/client"
import { z } from "zod"
import { ApiError } from "@/lib/api/errors"
import { audit } from "@/lib/audit/log"
import { publishDomainEvent, type DomainEvent } from "@/lib/events/publish"
import { logger } from "@/lib/logger"
import { prisma as defaultPrisma } from "@/lib/prisma"
import { STAFF_ROLES } from "@/lib/role-policy"

export const RECURRENCE_SETTINGS_KEY = "requests.recurrence"

export const MONTH_END_RULES = ["CLAMP_TO_MONTH_END", "NEXT_MONTH_FIRST_DAY"] as const
export const BUSINESS_DAY_SHIFTS = ["NONE", "NEXT_BUSINESS_DAY", "PREVIOUS_BUSINESS_DAY"] as const
export type MonthEndRule = (typeof MONTH_END_RULES)[number]
export type BusinessDayShift = (typeof BUSINESS_DAY_SHIFTS)[number]

export type RecurrenceSettings = {
  monthEndRule: MonthEndRule
  businessDayShift: BusinessDayShift
  timeZone: string
  /** 1 — понедельник … 7 — воскресенье. */
  workDays: number[]
  /** Нерабочие праздничные дни «ГГГГ-ММ-ДД» в поясе Заказчика (для переноса на рабочий день). */
  holidays: string[]
}

export const DEFAULT_RECURRENCE_SETTINGS: RecurrenceSettings = {
  monthEndRule: "CLAMP_TO_MONTH_END",
  businessDayShift: "NONE",
  timeZone: "Asia/Novosibirsk",
  workDays: [1, 2, 3, 4, 5],
  holidays: [],
}

export const recurrenceSettingsSchema = z
  .object({
    monthEndRule: z.enum(MONTH_END_RULES),
    businessDayShift: z.enum(BUSINESS_DAY_SHIFTS),
    timeZone: z.string().min(1).max(64),
    workDays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    holidays: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(400),
  })
  .partial()

export function parseRecurrenceSettings(value: unknown): RecurrenceSettings {
  const parsed = recurrenceSettingsSchema.safeParse(value)
  const merged = { ...DEFAULT_RECURRENCE_SETTINGS, ...(parsed.success ? parsed.data : {}) }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: merged.timeZone })
  } catch {
    merged.timeZone = DEFAULT_RECURRENCE_SETTINGS.timeZone
  }
  return merged
}

type Db = PrismaClient | Prisma.TransactionClient

export async function readRecurrenceSettings(db: Db = defaultPrisma): Promise<RecurrenceSettings> {
  const row = await db.siteSetting.findUnique({ where: { key: RECURRENCE_SETTINGS_KEY }, select: { value: true } })
  return parseRecurrenceSettings(row?.value)
}

export async function writeRecurrenceSettings(
  actor: { id: string },
  patch: z.infer<typeof recurrenceSettingsSchema>,
  meta: { ip?: string | null; userAgent?: string | null } = {},
  client: PrismaClient = defaultPrisma,
): Promise<RecurrenceSettings> {
  return client.$transaction(async (tx) => {
    const before = await readRecurrenceSettings(tx)
    const next = parseRecurrenceSettings({ ...before, ...patch })
    await tx.siteSetting.upsert({
      where: { key: RECURRENCE_SETTINGS_KEY },
      create: { key: RECURRENCE_SETTINGS_KEY, value: next as unknown as Prisma.InputJsonValue, updatedById: actor.id },
      update: { value: next as unknown as Prisma.InputJsonValue, updatedById: actor.id },
    })
    await audit(
      { actorId: actor.id, action: "siteSetting.update", entity: "SiteSetting", entityId: RECURRENCE_SETTINGS_KEY, before, after: next, meta },
      tx,
    )
    return next
  })
}

// ===== расчёт срока =====

function isoWeekday(date: TZDate) {
  return date.getDay() === 0 ? 7 : date.getDay()
}

function localDayKey(date: TZDate) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
}

function daysInMonth(year: number, monthIndex: number) {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
}

function isBusinessDay(date: TZDate, settings: RecurrenceSettings) {
  return settings.workDays.includes(isoWeekday(date)) && !settings.holidays.includes(localDayKey(date))
}

export function shiftToBusinessDay(date: Date, settings: RecurrenceSettings): Date {
  if (settings.businessDayShift === "NONE") return date
  const step = settings.businessDayShift === "NEXT_BUSINESS_DAY" ? 1 : -1
  let local = new TZDate(date.getTime(), settings.timeZone)
  for (let guard = 0; guard < 31 && !isBusinessDay(local, settings); guard += 1) {
    local = new TZDate(
      local.getFullYear(),
      local.getMonth(),
      local.getDate() + step,
      local.getHours(),
      local.getMinutes(),
      local.getSeconds(),
      settings.timeZone,
    )
  }
  return new Date(local.getTime())
}

export type NextOccurrence = { nominal: Date; deadline: Date; anchorDay: number | null }

export function nextOccurrence(input: {
  nominal: Date
  anchorDay: number | null
  recurrence: RequestRecurrence
  settings?: RecurrenceSettings
}): NextOccurrence | null {
  const settings = input.settings ?? DEFAULT_RECURRENCE_SETTINGS
  const tz = settings.timeZone
  const local = new TZDate(input.nominal.getTime(), tz)
  const time = [local.getHours(), local.getMinutes(), local.getSeconds()] as const
  let nominal: TZDate
  let anchorDay: number | null = input.anchorDay
  if (input.recurrence === "WEEKLY") {
    nominal = new TZDate(local.getFullYear(), local.getMonth(), local.getDate() + 7, ...time, tz)
    anchorDay = null
  } else if (input.recurrence === "MONTHLY") {
    const anchor = anchorDay ?? local.getDate()
    anchorDay = anchor
    // Период считается от месяца якоря: если прошлую итерацию перенесли на 1-е (NEXT_MONTH_FIRST_DAY),
    // её период — предыдущий месяц, иначе 31.01 → 01.03 → 01.05 вместо 31.03.
    let baseYear = local.getFullYear()
    let baseMonth = local.getMonth()
    if (local.getDate() === 1 && anchor > 1) {
      const prevYear = baseMonth === 0 ? baseYear - 1 : baseYear
      const prevMonth = (baseMonth + 11) % 12
      if (anchor > daysInMonth(prevYear, prevMonth)) {
        baseYear = prevYear
        baseMonth = prevMonth
      }
    }
    const year = baseMonth === 11 ? baseYear + 1 : baseYear
    const month = (baseMonth + 1) % 12
    const last = daysInMonth(year, month)
    if (anchor <= last) nominal = new TZDate(year, month, anchor, ...time, tz)
    else if (settings.monthEndRule === "CLAMP_TO_MONTH_END") nominal = new TZDate(year, month, last, ...time, tz)
    else nominal = new TZDate(year, month + 1, 1, ...time, tz)
  } else {
    return null
  }
  const nominalDate = new Date(nominal.getTime())
  return { nominal: nominalDate, deadline: shiftToBusinessDay(nominalDate, settings), anchorDay }
}

// ===== создание итерации =====

export type SpawnMode =
  /** Этап 2 (кабинет сотрудника включён): подразделение и назначение через событие «assign». */
  | "platform"
  /** Этап 1 (кабинет выключен): «Новая» с прежним исполнителем, как раньше. */
  | "stage1"

export type SpawnResult = { id: string; status: string; assignedToId: string | null; created: boolean } | null

type SpawnDeps = { db?: PrismaClient; publish?: (event: DomainEvent) => Promise<void>; now?: () => Date }

const log = logger.child({ module: "requests.recurrence" })

const sourceSelect = {
  id: true,
  parentId: true,
  depth: true,
  status: true,
  isPlanned: true,
  recurrence: true,
  premiseId: true,
  authorId: true,
  assignedToId: true,
  departmentId: true,
  workTypeId: true,
  type: true,
  priority: true,
  subject: true,
  description: true,
  slaDeadline: true,
  externalAddress: true,
  externalAddressNote: true,
  recurrenceAnchorDay: true,
  recurrenceNominalAt: true,
} as const

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
}

/**
 * Создаёт следующую итерацию завершённой плановой задачи. Идемпотентно: если итерация уже есть,
 * возвращает её с created=false. Ничего не делает для не плановых, без периодичности и не DONE.
 */
export async function spawnNextIteration(
  sourceId: string,
  options: { actorId: string | null; mode: SpawnMode },
  deps: SpawnDeps = {},
): Promise<SpawnResult> {
  const db = deps.db ?? defaultPrisma
  const existing = await db.request.findUnique({ where: { recurrenceSourceId: sourceId }, select: { id: true, status: true, assignedToId: true } })
  if (existing) return { ...existing, created: false }

  const source = await db.request.findUnique({ where: { id: sourceId }, select: { ...sourceSelect, completedAt: true } })
  if (!source) return null
  if (source.depth === 1 || source.parentId !== null) {
    throw new ApiError(409, "SUBTASK_RECURRENCE_FORBIDDEN", "Повторяемость (recurrence) запрещена для подзадач.")
  }
  if (!source.isPlanned || source.recurrence === "NONE" || source.status !== "DONE") return null

  // Итерация, созданная до этой версии (старый маршрут Этапа 1, без связи): привязываем, а не дублируем.
  // Старый маршрут создавал итерацию сразу после завершения — окно 5 минут исключает ручные задачи с той же темой.
  const legacy = source.completedAt
    ? await db.request.findFirst({
    where: {
      id: { not: source.id },
      recurrenceSourceId: null,
      isPlanned: true,
      recurrence: source.recurrence,
      subject: source.subject,
      authorId: source.authorId,
      premiseId: source.premiseId,
      slaDeadline: { gt: source.slaDeadline },
      createdAt: { gte: source.completedAt, lte: new Date(source.completedAt.getTime() + 5 * 60_000) },
    },
    select: { id: true, status: true, assignedToId: true },
    orderBy: { createdAt: "asc" },
  })
    : null
  if (legacy) {
    try {
      await db.request.update({ where: { id: legacy.id }, data: { recurrenceSourceId: source.id } })
      return { ...legacy, created: false }
    } catch (error) {
      if (!isUniqueViolation(error)) throw error
    }
  }

  const settings = await readRecurrenceSettings(db)
  const next = nextOccurrence({
    nominal: source.recurrenceNominalAt ?? source.slaDeadline,
    anchorDay: source.recurrenceAnchorDay,
    recurrence: source.recurrence,
    settings,
  })
  if (!next) return null

  let assigneeId: string | null = null
  if (source.assignedToId) {
    const assignee = await db.user.findFirst({
      where: { id: source.assignedToId, isActive: true, role: { in: [...STAFF_ROLES] } },
      select: { id: true, departmentId: true },
    })
    if (options.mode === "stage1") assigneeId = assignee?.id ?? null
    // Как при назначении через «Команду»: исполнитель состоит в подразделении задачи (или подразделения нет).
    else if (assignee && (source.departmentId === null || assignee.departmentId === source.departmentId)) assigneeId = assignee.id
  }
  const assignNow = options.mode === "platform" && assigneeId !== null
  const now = (deps.now ?? (() => new Date()))()

  let created: { id: string; status: string; assignedToId: string | null }
  try {
    created = await db.$transaction(async (tx) => {
      const request = await tx.request.create({
        data: {
          recurrenceSourceId: source.id,
          recurrenceAnchorDay: next.anchorDay,
          recurrenceNominalAt: next.nominal,
          premiseId: source.premiseId,
          authorId: source.authorId,
          departmentId: source.departmentId,
          workTypeId: source.workTypeId,
          assignedToId: assigneeId,
          type: source.type,
          priority: source.priority,
          subject: source.subject,
          description: source.description,
          externalAddress: source.externalAddress,
          externalAddressNote: source.externalAddressNote,
          status: assignNow ? "ASSIGNED" : "NEW",
          slaDeadline: next.deadline,
          isPlanned: true,
          recurrence: source.recurrence,
          createdAt: now,
        },
        select: { id: true, status: true, assignedToId: true },
      })
      await tx.requestEvent.create({
        data: {
          requestId: request.id,
          actorId: options.actorId,
          action: "recurrence_created",
          toStatus: "NEW",
          payload: { recurrenceSourceId: source.id, nominal: next.nominal.toISOString() },
          idempotencyKey: `recurrence:${source.id}`,
          createdAt: now,
        },
      })
      if (assignNow) {
        await tx.requestEvent.create({
          data: {
            requestId: request.id,
            actorId: options.actorId,
            action: "assign",
            fromStatus: "NEW",
            toStatus: "ASSIGNED",
            payload: { assigneeId, previousAssigneeId: null, reason: "recurrence" },
            createdAt: new Date(now.getTime() + 1),
          },
        })
      }
      await audit(
        {
          actorId: options.actorId,
          action: "request.recurrence",
          entity: "Request",
          entityId: request.id,
          before: { recurrenceSourceId: source.id },
          after: { status: request.status, assignedToId: request.assignedToId, slaDeadline: next.deadline.toISOString() },
        },
        tx,
      )
      return request
    })
  } catch (error) {
    if (isUniqueViolation(error)) {
      const again = await db.request.findUnique({ where: { recurrenceSourceId: sourceId }, select: { id: true, status: true, assignedToId: true } })
      if (again) return { ...again, created: false }
    }
    throw error
  }

  if (options.mode === "platform") {
    const publish = deps.publish ?? publishDomainEvent
    const base = {
      requestId: created.id,
      actorId: options.actorId,
      departmentId: source.departmentId,
      previousAssigneeId: null,
      occurredAt: now.toISOString(),
    }
    // Без исполнителя «Новую» задачу получает руководитель подразделения (request.created).
    await publish(
      assignNow
        ? { ...base, type: "request.assigned", fromStatus: "NEW", toStatus: "ASSIGNED", assigneeId }
        : { ...base, type: "request.created", fromStatus: null, toStatus: "NEW", assigneeId: null },
    )
  }
  log.info("Создана следующая итерация плановой задачи", { sourceId, requestId: created.id, status: created.status })
  return { ...created, created: true }
}

/**
 * Страховка планировщика: завершённые плановые задачи без следующей итерации (например, сбой после
 * фиксации завершения). Повторный запуск ничего не дублирует.
 */
export async function reconcileRecurringTasks(
  options: { mode: SpawnMode; limit?: number; since?: Date },
  deps: SpawnDeps = {},
): Promise<{ checked: number; created: number }> {
  const db = deps.db ?? defaultPrisma
  const orphans = await db.request.findMany({
    where: {
      parentId: null,
      depth: 0,
      isPlanned: true,
      recurrence: { not: "NONE" },
      status: "DONE",
      recurrenceNext: { is: null },
      ...(options.since ? { completedAt: { gte: options.since } } : {}),
    },
    select: { id: true },
    orderBy: { completedAt: "asc" },
    take: options.limit ?? 200,
  })
  let created = 0
  for (const row of orphans) {
    try {
      const result = await spawnNextIteration(row.id, { actorId: null, mode: options.mode }, deps)
      if (result?.created) created += 1
    } catch (error) {
      log.error("Не удалось создать итерацию плановой задачи", { sourceId: row.id, error: error instanceof Error ? error : String(error) })
    }
  }
  return { checked: orphans.length, created }
}
