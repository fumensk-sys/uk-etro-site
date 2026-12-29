/**
 * Заявки для контроля сроков (ТЗ 3.3.3) на схеме платформы.
 *
 * - Сроки: открытые заявки, у которых срок попадает в окно задачи.
 * - Непринятие: заявки в статусе «Назначена» (`ASSIGNED`) независимо от срока.
 *   Время назначения — последнее событие журнала `RequestEvent`, которое
 *   перевело заявку в `ASSIGNED`: назначение, переназначение или возврат
 *   новому исполнителю после согласования. Принятие (`ACCEPTED`) снимает
 *   эскалацию. Без такого события (данные Этапа 1) эскалации нет.
 */
import type { PrismaClient } from "@prisma/client"
import { CLOSED_REQUEST_STATUSES, type TrackedRequest } from "./planner"
import type { DeadlineSource } from "./job"

export function createPrismaDeadlineSource(db: PrismaClient): DeadlineSource {
  return {
    async findTracked({ dueAfter, dueBefore }) {
      const rows = await db.request.findMany({
        where: {
          parentId: null,
          blockedAt: null,
          status: { notIn: [...CLOSED_REQUEST_STATUSES] as never[] },
          OR: [{ slaDeadline: { gte: dueAfter, lte: dueBefore } }, { status: "ASSIGNED", assignedToId: { not: null } }],
        },
        select: {
          id: true,
          status: true,
          assignedToId: true,
          departmentId: true,
          slaDeadline: true,
          events: {
            where: { toStatus: "ASSIGNED" },
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { createdAt: true },
          },
        },
        orderBy: { slaDeadline: "asc" },
        take: 1000,
      })
      return rows.map((row): TrackedRequest => {
        const unaccepted = row.status === "ASSIGNED"
        return {
          id: row.id,
          status: row.status,
          assigneeId: row.assignedToId,
          departmentId: row.departmentId,
          dueAt: row.slaDeadline,
          assignedAt: unaccepted ? (row.events[0]?.createdAt ?? null) : null,
          accepted: !unaccepted,
        }
      })
    },
  }
}
