/**
 * Задача планировщика «premises.availability» (ТЗ 3.7.3). Раз в час проверяет занятые и
 * ремонтируемые помещения, у которых наступила подтверждённая дата готовности или плановая
 * дата освобождения:
 *
 * - готовность подтверждена, договор на эту дату не действует, автопубликация разрешена —
 *   помещение становится свободным и открывается в выдаче (журнал: premise.autoOpen);
 * - нет подтверждения, аренда продлена или автопубликация не разрешена — помещение не
 *   открывается, администратор получает одно напоминание на причину и дату
 *   (журнал: premise.autoOpenBlocked, уведомление premise.availabilityReminder).
 *
 * Напоминание считается отправленным, только когда уведомление создано. Если уведомления
 * выключены или правило отключено, журнал пишется один раз, а отправка повторяется при
 * следующих запусках (счётчик pending). После изменения вводных (ключ в помещении сброшен)
 * задача напоминает снова, даже по той же причине и дате.
 *
 * Задача идемпотентна: повторный или пропущенный запуск не дублирует ни открытие, ни
 * напоминание. С выключенным флагом premiseAvailability ничего не делает.
 */

import type { Prisma, PrismaClient } from "@prisma/client"
import { audit } from "@/lib/audit/log"
import { CUSTOMER_TIME_ZONE, formatDateRu, isoDateToDate, toIsoDate, todayIn } from "@/lib/billing/period"
import { getCapability } from "@/lib/capabilities"
import { notificationKey, notify, type DomainEvent, type NotifyResult } from "@/lib/notifications"
import { prisma } from "@/lib/prisma"
import { registerJob } from "@/lib/scheduler/registry"
import {
  availabilityDecision,
  leaseContract,
  openChanges,
  parsePendingReminder,
  pendingReminderKey,
  REMINDER_REASON_LABELS,
  reminderKey,
  type Occupancy,
  type Visibility,
} from "./availability"
import { readDisplayRule } from "./settings"

export type PremiseJobDeps = {
  db?: PrismaClient
  enabled?: () => boolean
  notify?: (event: DomainEvent, options: { tx: Prisma.TransactionClient }) => Promise<NotifyResult>
  logError?: (message: string, details: Record<string, unknown>) => void
}

type Outcome = "opened" | "reminded" | "pending" | "none"

/** Уведомление создано сейчас или раньше (тот же ключ идемпотентности, повтор отправки). */
function delivered(result: NotifyResult) {
  return result.status === "created" || result.status === "duplicate"
}

/** Почему уведомление не создано — для журнала. */
function notSentReason(result: NotifyResult) {
  return result.status === "skipped" ? result.reason : result.status
}

async function processPremise(
  tx: Prisma.TransactionClient,
  premiseId: string,
  today: string,
  since: string,
  send: NonNullable<PremiseJobDeps["notify"]>,
): Promise<Outcome> {
  await tx.$queryRaw`SELECT "id" FROM "Premise" WHERE "id" = ${premiseId} FOR UPDATE`
  const premise = await tx.premise.findUniqueOrThrow({
    where: { id: premiseId },
    include: {
      building: { select: { name: true } },
      contracts: { where: { status: "ACTIVE" }, select: { status: true, endDate: true } },
    },
  })
  const fields = {
    status: premise.status as Occupancy,
    visibility: premise.visibility as Visibility,
    plannedVacateAt: premise.plannedVacateAt ? toIsoDate(premise.plannedVacateAt) : null,
    readyAt: premise.readyAt ? toIsoDate(premise.readyAt) : null,
    autoPublish: premise.autoPublish,
  }
  const decision = availabilityDecision(
    { ...fields, isArchived: premise.isArchived },
    premise.contracts.map(leaseContract),
    today,
  )

  if (decision.kind === "open") {
    const changes = openChanges(fields, await readDisplayRule(tx))
    await tx.premise.update({ where: { id: premiseId }, data: changes })
    await audit(
      {
        actorId: null,
        action: "premise.autoOpen",
        entity: "Premise",
        entityId: premiseId,
        before: { ...fields, tenantId: premise.tenantId },
        after: {
          status: changes.status,
          visibility: changes.visibility,
          plannedVacateAt: null,
          readyAt: null,
          autoPublish: false,
          tenantId: null,
        },
        reason: `Наступила подтверждённая дата готовности ${formatDateRu(decision.readyAt)}`,
      },
      tx,
    )
    return "opened"
  }

  if (decision.kind === "remind") {
    const key = reminderKey(decision.reason, decision.date)
    if (premise.availabilityNoticeKey === key) return "none"
    // Решение уже в журнале, но уведомление не создано: повторяем отправку с прежним ключом
    // уведомления. Иначе решение новое (впервые или после сброса ключа изменением вводных) и
    // уведомление тоже новое, даже если причина и дата прежние.
    const pending = parsePendingReminder(premise.availabilityNoticeKey)
    const logged = pending?.key === key
    const decidedAt = logged ? pending.since : since
    const result = await send(
      {
        type: "premise.availabilityReminder",
        premiseId,
        premiseLabel: `${premise.building.name}, помещение ${premise.number}`.slice(0, 200),
        reason: decision.reason,
        readyAt: isoDateToDate(decision.date),
        idempotencyKey: notificationKey("premise.availabilityReminder", premiseId, key, decidedAt),
      },
      { tx },
    )
    const sent = delivered(result)
    if (!logged) {
      await audit(
        {
          actorId: null,
          action: "premise.autoOpenBlocked",
          entity: "Premise",
          entityId: premiseId,
          after: { reason: decision.reason, date: decision.date, ...(sent ? {} : { notification: notSentReason(result) }) },
          reason: REMINDER_REASON_LABELS[decision.reason],
        },
        tx,
      )
    }
    if (sent || !logged) {
      await tx.premise.update({
        where: { id: premiseId },
        data: { availabilityNoticeKey: sent ? key : pendingReminderKey(key, decidedAt) },
      })
    }
    return sent ? "reminded" : "pending"
  }
  return "none"
}

export async function runPremiseAvailability(now: Date, deps: PremiseJobDeps = {}) {
  const db = deps.db ?? prisma
  const enabled = deps.enabled ?? (() => getCapability("premiseAvailability").enabled)
  if (!enabled()) return { skipped: true, checked: 0, opened: 0, reminded: 0, pending: 0, failed: 0 }
  const send = deps.notify ?? ((event, options) => notify(event, options))
  const today = todayIn(CUSTOMER_TIME_ZONE, now)
  const todayDate = isoDateToDate(today)
  const candidates = await db.premise.findMany({
    where: {
      isArchived: false,
      status: { not: "FREE" },
      OR: [{ readyAt: { lte: todayDate } }, { plannedVacateAt: { lte: todayDate } }],
    },
    select: { id: true },
    orderBy: { id: "asc" },
  })
  const result = { skipped: false, checked: candidates.length, opened: 0, reminded: 0, pending: 0, failed: 0 }
  for (const { id } of candidates) {
    try {
      const outcome = await db.$transaction((tx) => processPremise(tx, id, today, now.toISOString(), send))
      if (outcome === "opened") result.opened += 1
      if (outcome === "reminded") result.reminded += 1
      if (outcome === "pending") result.pending += 1
    } catch (error) {
      result.failed += 1
      deps.logError?.("premises.availability.failed", { premiseId: id, error: error instanceof Error ? error.message : String(error) })
    }
  }
  // Слот с ошибкой планировщик повторит: решения идемпотентны.
  if (result.failed > 0) throw new Error(`Не обработано помещений: ${result.failed} из ${result.checked}.`)
  return result
}

export function registerPremiseJobs() {
  registerJob({
    key: "premises.availability",
    description: "Открытие помещений по подтверждённой готовности и напоминания администратору (ТЗ 3.7.3)",
    schedule: { cron: "5 * * * *" },
    async run({ now, log }) {
      return runPremiseAvailability(now, {
        logError: (message, details) => log.error(message, details as never),
      })
    },
  })
}
