/**
 * Заявки для контроля сроков на текущей схеме. На Этапе 1 у заявки нет
 * времени назначения и признака принятия — эскалация непринятия включится,
 * когда машина состояний платформы (`RequestEvent`, статусы ASSIGNED/ACCEPTED)
 * появится в `main`: тогда `assignedAt` берётся из последнего события назначения.
 */
import type { PrismaClient } from "@prisma/client"
import { CLOSED_REQUEST_STATUSES, type TrackedRequest } from "./planner"
import type { DeadlineSource } from "./job"

export function createPrismaDeadlineSource(db: PrismaClient): DeadlineSource {
  return {
    async findTracked({ dueAfter, dueBefore }) {
      const rows = await db.request.findMany({
        where: {
          status: { notIn: [...CLOSED_REQUEST_STATUSES] as never[] },
          slaDeadline: { gte: dueAfter, lte: dueBefore },
        },
        select: { id: true, status: true, assignedToId: true, departmentId: true, slaDeadline: true },
        orderBy: { slaDeadline: "asc" },
        take: 1000,
      })
      return rows.map(
        (row): TrackedRequest => ({
          id: row.id,
          status: row.status,
          assigneeId: row.assignedToId,
          departmentId: row.departmentId,
          dueAt: row.slaDeadline,
          assignedAt: null,
          accepted: row.status !== "NEW",
        }),
      )
    },
  }
}
