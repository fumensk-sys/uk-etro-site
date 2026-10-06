import { Prisma } from "@prisma/client"
import { requireCurrentUser } from "@/lib/auth-server"
import { moduleLog } from "@/lib/inquiries/log"
import { prisma } from "@/lib/prisma"
import { requireSameOrigin } from "@/lib/security/request-security"
import { createPaidWorkHandlers, type PaidWorkRow } from "./route"
import type { PaidWorkStatusValue } from "./status"

const log = moduleLog("paid-works")
const personSelect = { id: true, firstName: true, lastName: true } as const

const rowInclude = {
  premise: { select: { number: true, building: { select: { name: true } } } },
  assignedTo: { select: personSelect },
  paidWork: {
    include: {
      requiredBy: { select: personSelect },
      decidedBy: { select: personSelect },
      events: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { actor: { select: personSelect } } },
    },
  },
} satisfies Prisma.RequestInclude

type RequestWithPaidWork = Prisma.RequestGetPayload<{ include: typeof rowInclude }>

const decimal = (value: Prisma.Decimal | null) => (value === null ? null : value.toFixed(2))

function toRow(request: RequestWithPaidWork): PaidWorkRow {
  const approval = request.paidWork
  return {
    requestId: request.id,
    subject: request.subject,
    paidWorkStatus: request.paidWorkStatus,
    externalAddress: request.externalAddress,
    premiseLabel: request.premise ? `${request.premise.building.name}, помещение ${request.premise.number}` : null,
    assigneeName: request.assignedTo ? `${request.assignedTo.firstName} ${request.assignedTo.lastName}`.trim() : null,
    approval: approval
      ? {
          id: approval.id,
          basis: approval.basis,
          conditions: approval.conditions,
          amount: decimal(approval.amount),
          paidAmount: decimal(approval.paidAmount),
          paidAt: approval.paidAt,
          permitReason: approval.permitReason,
          declineReason: approval.declineReason,
          decidedAt: approval.decidedAt,
          requiredBy: approval.requiredBy,
          decidedBy: approval.decidedBy,
          events: approval.events,
        }
      : null,
  }
}

async function staffUser(request: Request) {
  const user = await requireCurrentUser(request)
  return user ? { id: user.id, role: user.role, departmentId: null } : null
}

export const paidWorkHandlers = createPaidWorkHandlers({
  requireSameOrigin: (request) => requireSameOrigin(request),
  requireUser: staffUser,
  async listQueue(statuses) {
    const rows = await prisma.request.findMany({
      where: { paidWorkStatus: { in: statuses } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 200,
      include: rowInclude,
    })
    return rows.map(toRow)
  },
  async findPaidWork(requestId) {
    const row = await prisma.request.findUnique({ where: { id: requestId }, include: rowInclude })
    return row ? toRow(row) : null
  },
  async applyChange(requestId, expectedStatus, change, event) {
    const { status, ...fields } = change
    const data = {
      ...fields,
      amount: fields.amount === undefined ? undefined : new Prisma.Decimal(fields.amount),
      paidAmount: fields.paidAmount === undefined ? undefined : new Prisma.Decimal(fields.paidAmount),
    }
    return prisma.$transaction(async (tx) => {
      // Условие по статусу отсекает параллельное решение по той же заявке. Действие без
      // смены статуса записывает прежнее значение: updateMany с пустыми данными
      // возвращает count 0 и выглядел бы как гонка.
      const updated = await tx.request.updateMany({
        where: { id: requestId, paidWorkStatus: expectedStatus },
        data: { paidWorkStatus: (status ?? expectedStatus) as PaidWorkStatusValue },
      })
      if (updated.count === 0) return false
      const approval = await tx.paidWorkApproval.upsert({
        where: { requestId },
        create: { requestId, ...data },
        update: data,
        select: { id: true },
      })
      await tx.paidWorkEvent.create({
        data: {
          approvalId: approval.id,
          type: event.type,
          actorId: event.actorId,
          fromStatus: event.fromStatus,
          toStatus: event.toStatus,
          comment: event.comment,
          metadata: event.metadata ?? undefined,
        },
      })
      return true
    })
  },
  async onDecision(requestId, outcome, actor, reason) {
    // До машины состояний (PR-3 чата 1): переход approve / decline_approval и notify
    // подключаются здесь. Пока решение фиксируется в журнале модуля.
    log.info("decision", { requestId, outcome, actorId: actor.id, reason })
  },
  async audit(entry) {
    log.info("audit", { ...entry })
  },
})
