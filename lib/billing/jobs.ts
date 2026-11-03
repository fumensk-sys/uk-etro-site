/**
 * Задача «billing.reading-period» (ТЗ 3.5.5): напоминание о передаче показаний.
 *
 * Показания за месяц принимаются до 10-го числа следующего месяца включительно
 * (READING_GRACE_DAYS). Каждый день в 09:00 по времени Заказчика, с 1-го по 10-е число,
 * задача проверяет прошедший месяц: кому из ответственных за приборы и арендаторов ещё
 * нужно передать показания. Напоминание уходит один раз за период (ключ уведомления —
 * период), пропущенный запуск догоняется на следующий день окна. Кто уже передал показания
 * по всем своим приборам, напоминание не получает. С выключенным флагом METERS задача ничего
 * не делает.
 */

import type { PrismaClient } from "@prisma/client"
import { getCapability } from "@/lib/capabilities"
import { notificationKey, notify, type DomainEvent } from "@/lib/notifications"
import { prisma } from "@/lib/prisma"
import { registerJob } from "@/lib/scheduler/registry"
import {
  addDays,
  CUSTOMER_TIME_ZONE,
  isoDateToDate,
  periodEnd,
  periodOf,
  previousPeriod,
  todayIn,
  type Period,
} from "./period"
import { READING_GRACE_DAYS } from "./readings"

/** Ограничение события meters.readingPeriodStarted на число получателей. */
const MAX_RECIPIENTS = 5000

export type BillingJobDeps = {
  db?: PrismaClient
  enabled?: () => boolean
  notify?: (event: DomainEvent) => Promise<unknown>
}

/**
 * Приборы, по которым за период ещё нет принятого к проверке показания (на проверке или
 * подтверждено): действующие, установленные до конца периода. Возвращённое на исправление
 * показание требует действия, поэтому такой прибор тоже в списке.
 */
export async function readingRecipients(period: Period, db: PrismaClient = prisma): Promise<string[]> {
  const meters = await db.meter.findMany({
    where: {
      isArchived: false,
      installedAt: { lt: isoDateToDate(periodEnd(period)) },
      readings: { none: { kind: "REGULAR", period, activeKey: { not: null }, status: { in: ["SUBMITTED", "CONFIRMED"] } } },
    },
    select: {
      isShared: true,
      responsibleId: true,
      premise: {
        select: {
          tenantId: true,
          contracts: { where: { status: "ACTIVE" }, select: { tenantId: true } },
        },
      },
    },
  })
  const ids = new Set<string>()
  for (const meter of meters) {
    if (meter.responsibleId) ids.add(meter.responsibleId)
    // Общий прибор снимает ответственный сотрудник; арендатор передаёт показания своих приборов.
    if (meter.isShared || !meter.premise) continue
    if (meter.premise.tenantId) ids.add(meter.premise.tenantId)
    for (const contract of meter.premise.contracts) ids.add(contract.tenantId)
  }
  if (ids.size === 0) return []
  const active = await db.user.findMany({
    where: { id: { in: [...ids] }, isActive: true },
    select: { id: true },
    orderBy: { id: "asc" },
  })
  return active.map((user) => user.id)
}

export type ReadingReminderResult = { skipped: boolean; period: Period | null; recipients: number; events: number }

export async function runReadingPeriodReminder(now: Date, deps: BillingJobDeps = {}): Promise<ReadingReminderResult> {
  const db = deps.db ?? prisma
  const enabled = deps.enabled ?? (() => getCapability("meters").enabled)
  if (!enabled()) return { skipped: true, period: null, recipients: 0, events: 0 }
  const today = todayIn(CUSTOMER_TIME_ZONE, now)
  // Вне окна приёма показаний (после 10-го числа) напоминать не о чем.
  if (Number(today.slice(8, 10)) > READING_GRACE_DAYS) return { skipped: false, period: null, recipients: 0, events: 0 }

  const period = previousPeriod(periodOf(today))
  const endsAt = addDays(periodEnd(period), READING_GRACE_DAYS - 1)
  const recipients = await readingRecipients(period, db)
  const send = deps.notify ?? ((event: DomainEvent) => notify(event))
  let events = 0
  for (let index = 0; index * MAX_RECIPIENTS < recipients.length; index += 1) {
    const recipientIds = recipients.slice(index * MAX_RECIPIENTS, (index + 1) * MAX_RECIPIENTS)
    await send({
      type: "meters.readingPeriodStarted",
      periodKey: period,
      recipientIds,
      endsAt: isoDateToDate(endsAt),
      // Один ключ на период (и часть списка): повторный запуск в окне не дублирует напоминание.
      idempotencyKey: notificationKey("meters.readingPeriodStarted", period, index),
    })
    events += 1
  }
  return { skipped: false, period, recipients: recipients.length, events }
}

export function registerBillingJobs() {
  registerJob({
    key: "billing.reading-period",
    description: "Напоминание о передаче показаний приборов учёта за прошедший месяц (ТЗ 3.5.5)",
    schedule: { cron: "0 9 * * *" },
    run: ({ now }) => runReadingPeriodReminder(now),
  })
}
