import { Prisma, type RequestStatus } from "@prisma/client"
import { requestAccessWhere } from "@/lib/access/requests"
import { ApiError } from "@/lib/api/errors"
import { audit } from "@/lib/audit/log"
import { requireCurrentUser } from "@/lib/auth-server"
import { deleteFile, fileUrl, saveFile } from "@/lib/files"
import { logger } from "@/lib/logger"
import { prisma } from "@/lib/prisma"
import { transition } from "@/lib/requests/state-machine"
import { parseRequestLookup } from "@/lib/requests/number"
import type { StaffUser } from "@/lib/inquiries/route"
import { getClientAddress, requireSameOrigin } from "@/lib/security/request-security"
import { PAID_WORK_DOCUMENT_LABELS, PAID_WORK_FILE_OWNER, paidWorkDocumentPolicy } from "./documents"
import { createPaidWorkHandlers, type PaidWorkDeps, type PaidWorkMeta, type PaidWorkRow } from "./route"
import type { PaidWorkStatusValue } from "./status"

const log = logger.child({ module: "paid-works" })
const personSelect = { id: true, firstName: true, lastName: true } as const

const rowInclude = {
  premise: { select: { number: true, building: { select: { name: true } } } },
  assignedTo: { select: personSelect },
  events: {
    where: { action: "submit_for_approval" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 1,
    select: { payload: true, createdAt: true, actor: { select: personSelect } },
  },
  paidWork: {
    include: {
      requiredBy: { select: personSelect },
      decidedBy: { select: personSelect },
      documents: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: {
          file: { select: { id: true, originalName: true, mime: true, size: true, uploadedBy: { select: personSelect } } },
        },
      },
      events: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { actor: { select: personSelect } } },
    },
  },
} satisfies Prisma.RequestInclude

type RequestWithPaidWork = Prisma.RequestGetPayload<{ include: typeof rowInclude }>

const decimal = (value: Prisma.Decimal | string | null | undefined) =>
  value === null || value === undefined ? null : new Prisma.Decimal(value).toFixed(2)

function submissionOf(request: RequestWithPaidWork): PaidWorkRow["submission"] {
  const event = request.events[0]
  const comment = (event?.payload as { comment?: unknown } | null)?.comment
  if (!event || typeof comment !== "string" || !comment.trim()) return null
  return { comment: comment.trim(), at: event.createdAt, actor: event.actor }
}

function toRow(request: RequestWithPaidWork, canOpenRequest: boolean): PaidWorkRow {
  const approval = request.paidWork
  return {
    requestDescription: request.description,
    submission: submissionOf(request),
    requestId: request.id,
    requestNumber: request.number,
    parentId: request.parentId,
    depth: request.depth,
    subject: request.subject,
    paidWorkStatus: request.paidWorkStatus,
    requestStatus: request.status,
    externalAddress: request.externalAddress,
    premiseLabel: request.premise ? `${request.premise.building.name}, помещение ${request.premise.number}` : null,
    assigneeName: request.assignedTo ? `${request.assignedTo.firstName} ${request.assignedTo.lastName}`.trim() : null,
    canOpenRequest,
    approval: approval
      ? {
          id: approval.id,
          updatedAt: approval.updatedAt,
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
          documents: approval.documents.map((document) => ({
            id: document.id,
            kind: document.kind,
            fileName: document.file.originalName,
            mime: document.file.mime,
            size: document.file.size,
            url: fileUrl(document.file.id),
            uploadedBy: document.file.uploadedBy,
            createdAt: document.createdAt,
          })),
          events: approval.events,
        }
      : null,
  }
}

const auditSelect = {
  basis: true,
  conditions: true,
  amount: true,
  paidAmount: true,
  paidAt: true,
  permitReason: true,
  declineReason: true,
} as const

type AuditFields = {
  basis?: string
  conditions?: string
  amount?: Prisma.Decimal | string | null
  paidAmount?: Prisma.Decimal | string | null
  paidAt?: Date | null
  permitReason?: string | null
  declineReason?: string | null
}

// Суммы и даты для журнала действий: он доступен только ADMIN (/admin/audit), в историю заявки не идут.
function auditView(fields: AuditFields | null): Record<string, unknown> {
  if (!fields) return {}
  return {
    basis: fields.basis,
    conditions: fields.conditions,
    amount: decimal(fields.amount),
    paidAmount: decimal(fields.paidAmount),
    paidAt: fields.paidAt ?? null,
    permitReason: fields.permitReason ?? null,
    declineReason: fields.declineReason ?? null,
  }
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
}

/**
 * История заявки (RequestEvent, без смены её статуса) и журнал действий — в транзакции решения.
 * recordRequestEvent платформы транзакцию не принимает и проверяет видимость заявки, а договорной
 * отдел ведёт платные работы и по заявкам чужих подразделений. В payload нет сумм: историю заявки
 * видит исполнитель (ТЗ 3.4.3).
 */
async function recordPaidWorkHistory(
  tx: Prisma.TransactionClient,
  input: {
    requestId: string
    actorId: string
    action: string
    paidWorkEventId: string
    from: PaidWorkStatusValue
    to: PaidWorkStatusValue
    reason: string | null
    meta: PaidWorkMeta
    before?: Record<string, unknown>
    after?: Record<string, unknown>
    payload?: Record<string, unknown>
  },
): Promise<void> {
  const request = await tx.request.findUniqueOrThrow({ where: { id: input.requestId }, select: { status: true } })
  await tx.requestEvent.create({
    data: {
      requestId: input.requestId,
      actorId: input.actorId,
      action: `paid_work.${input.action}`,
      fromStatus: request.status,
      toStatus: request.status,
      payload: {
        paidWorkStatusFrom: input.from,
        paidWorkStatusTo: input.to,
        paidWorkEventId: input.paidWorkEventId,
        ...input.payload,
      } as Prisma.InputJsonValue,
    },
  })
  await audit(
    {
      actorId: input.actorId,
      action: `paid_work.${input.action}`,
      entity: "Request",
      entityId: input.requestId,
      before: { paidWorkStatus: input.from, ...input.before },
      after: { paidWorkStatus: input.to, ...input.after },
      reason: input.reason,
      meta: input.meta,
    },
    tx,
  )
}

/**
 * Видимость в «Платных работах» (решение PM 06.11 по ТЗ 3.4, правило v1.5 контракта платформы у чата 1):
 * договорной отдел видит все заявки маршрута платных работ и все ON_APPROVAL независимо от
 * подразделения, любую другую заявку — как её карточку (requestAccessWhere). Администратор видит всё.
 */
export function paidWorkVisibleWhere(viewer: StaffUser, access: Prisma.RequestWhereInput): Prisma.RequestWhereInput {
  // Договорной отдел открывает любую заявку: признак «Требует согласования» ставится на заявке,
  // которая ещё не в маршруте. Очередь сужают статусы в listQueue.
  if (viewer.role === "CONTRACT_OFFICER") return {}
  return access
}

/** Полный id, порядковый номер («1024», «№ 1024», «#1024») или прежний 6-значный короткий код CUID («FG536F»). */
export function requestIdMatch(input: string): Prisma.RequestWhereInput {
  const { raw, number, shortCode } = parseRequestLookup(input)
  if (number === null && !shortCode) return { id: raw }
  const or: Prisma.RequestWhereInput[] = [{ id: raw }]
  if (number !== null) or.push({ number })
  if (shortCode) or.push({ id: { endsWith: shortCode, mode: "insensitive" } })
  return { OR: or }
}

const accessOf = (viewer: StaffUser) =>
  requestAccessWhere({ id: viewer.id, role: viewer.role, departmentId: viewer.departmentId ?? null })

/** Заявки, карточку которых viewer может открыть: ссылка «Открыть заявку» не ведёт на 404. */
async function openableIds(ids: string[], access: Prisma.RequestWhereInput): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = await prisma.request.findMany({ where: { AND: [{ id: { in: ids } }, access] }, select: { id: true } })
  return new Set(rows.map((row) => row.id))
}

/** Решение по той же заявке уже записал кто-то другой: транзакция откатывается, ответ — 409. */
class PaidWorkConflict extends Error {}

async function staffUser(request: Request) {
  const user = await requireCurrentUser(request)
  return user ? { id: user.id, role: user.role, departmentId: user.departmentId ?? null } : null
}

export const paidWorkProductionDeps: PaidWorkDeps = {
  requireSameOrigin: (request) => requireSameOrigin(request),
  requireUser: staffUser,
  clientIp: (request) => getClientAddress(request),
  async listQueue(filter, viewer) {
    const access = await accessOf(viewer)
    const rows = await prisma.request.findMany({
      where: {
        AND: [
          { parentId: null },
          {
            OR: [
              { paidWorkStatus: { in: filter.paidStatuses } },
              { status: { in: filter.requestStatuses as RequestStatus[] } },
            ],
          },
          paidWorkVisibleWhere(viewer, access),
        ],
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 200,
      include: rowInclude,
    })
    const openable = await openableIds(rows.map((row) => row.id), access)
    return rows.map((row) => toRow(row, openable.has(row.id)))
  },
  async findPaidWork(requestId, viewer, options) {
    const access = await accessOf(viewer)
    const match = requestIdMatch(requestId)
    const where: Prisma.RequestWhereInput =
      options?.visibleOnly === false ? match : { AND: [match, paidWorkVisibleWhere(viewer, access)] }
    const rows = await prisma.request.findMany({ where, include: rowInclude, take: 2 })
    // Короткий номер, подходящий двум заявкам, не открываем: нужен полный id.
    if (rows.length !== 1) return null
    const row = rows[0]
    return toRow(row, (await openableIds([row.id], access)).has(row.id))
  },
  async applyChange(requestId, expectedStatus, change, event, commit, expectedVersion = null) {
    const { status, ...fields } = change
    const data = {
      ...fields,
      amount: fields.amount === undefined ? undefined : new Prisma.Decimal(fields.amount),
      paidAmount: fields.paidAmount === undefined ? undefined : new Prisma.Decimal(fields.paidAmount),
    }
    const nextStatus = (status ?? expectedStatus) as PaidWorkStatusValue
    return prisma.$transaction(async (tx) => {
      // Условие по статусу отсекает параллельное решение по той же заявке. Действие без
      // смены статуса записывает прежнее значение: updateMany с пустыми данными
      // возвращает count 0 и выглядел бы как гонка. Запись в строку заявки держит её до конца
      // транзакции, поэтому второе одновременное решение ждёт первое и ниже видит его версию.
      const requestMeta = await tx.request.findUnique({ where: { id: requestId }, select: { depth: true, parentId: true } })
      if (!requestMeta) return null
      if (requestMeta.depth === 1 || requestMeta.parentId !== null) {
        throw new ApiError(409, "SUBTASK_PAID_WORK_FORBIDDEN", "Согласование платных работ запрещено для подзадач.")
      }
      const updated = await tx.request.updateMany({
        where: { id: requestId, paidWorkStatus: expectedStatus },
        data: { paidWorkStatus: nextStatus },
      })
      if (updated.count === 0) return null
      const previous = await tx.paidWorkApproval.findUnique({ where: { requestId }, select: { ...auditSelect, updatedAt: true } })
      // «Входит в договор» на запрос мастера статус не меняет: без сверки версии два одновременных
      // ответа записали бы два события, две строки истории и журнала.
      if ((previous?.updatedAt.getTime() ?? null) !== (expectedVersion?.getTime() ?? null)) throw new PaidWorkConflict()
      const approval = await tx.paidWorkApproval.upsert({
        where: { requestId },
        create: { requestId, ...data },
        // Версия меняется при каждом действии, даже без изменённых полей (ответ «входит в договор»,
        // комментарий): по ней второе одновременное решение видит, что его уже опередили.
        update: { ...data, updatedAt: new Date() },
        select: { id: true },
      })
      const created = await tx.paidWorkEvent.create({
        data: {
          approvalId: approval.id,
          type: event.type,
          actorId: event.actorId,
          fromStatus: event.fromStatus,
          toStatus: event.toStatus,
          comment: event.comment,
          metadata: event.metadata ?? undefined,
        },
        select: { id: true },
      })
      const nonFinancialComment =
        event.type === "INCLUDED" ||
        event.type === "REQUIRED" ||
        event.type === "DECLINED" ||
        event.type === "PERMITTED_BEFORE_PAYMENT"
          ? event.comment
          : null
      await recordPaidWorkHistory(tx, {
        requestId,
        actorId: commit.actorId,
        action: commit.action,
        paidWorkEventId: created.id,
        from: expectedStatus,
        to: nextStatus,
        reason: commit.reason,
        meta: commit.meta,
        before: auditView(previous),
        after: auditView({ ...previous, ...fields }),
        payload: {
          eventType: event.type,
          ...(commit.reason ? { reason: commit.reason } : {}),
          ...(nonFinancialComment ? { comment: nonFinancialComment } : {}),
        },
      })
      return { eventId: created.id }
    }).catch((error: unknown) => {
      if (error instanceof PaidWorkConflict) return null
      // Первое действие по заявке: согласование одновременно создают оба запроса, второй упирается в requestId.
      if (isUniqueViolation(error)) return null
      throw error
    })
  },
  async onDecision(requestId, resolution, user, decision) {
    const actor = { id: user.id, role: user.role, departmentId: user.departmentId ?? null }
    const nonFinancialComment =
      decision.eventType === "INCLUDED" ||
      decision.eventType === "REQUIRED" ||
      decision.eventType === "DECLINED" ||
      decision.eventType === "PERMITTED_BEFORE_PAYMENT"
        ? decision.comment
        : null
    const payload = {
      ...(resolution === "decline_approval" ? { reason: decision.reason ?? "" } : {}),
      ...(decision.eventType ? { decision: decision.eventType } : {}),
      ...(decision.paidWorkStatus ? { paidWorkStatus: decision.paidWorkStatus } : {}),
      ...(nonFinancialComment ? { comment: nonFinancialComment } : {}),
    }
    const options = { idempotencyKey: `paid-work:${decision.decisionId}:${resolution}`, meta: decision.meta }
    for (let attempt = 0; ; attempt += 1) {
      const current = await prisma.request.findUnique({ where: { id: requestId }, select: { status: true } })
      // Признак поставлен до запроса исполнителя (внешняя заявка, ТЗ 3.4.4): возвращать нечего,
      // решение видно в карточке исполнителя через lib/paid-works/status.ts.
      if (current?.status !== "ON_APPROVAL") return null
      try {
        const result = await transition(requestId, resolution, actor, payload, options)
        return { status: result.request.status, assignedToId: result.request.assignedToId, replayed: result.replayed }
      } catch (error) {
        // Исполнителя переназначили в ту же секунду: перечитываем заявку и повторяем один раз.
        if (attempt === 0 && error instanceof ApiError && error.code === "STATE_CONFLICT") continue
        throw error
      }
    }
  },
  async addDocument({ requestId, kind, file, actor, idempotencyKey, meta }) {
    const request = await prisma.request.findUnique({
      where: { id: requestId },
      select: { paidWorkStatus: true, depth: true, parentId: true },
    })
    if (!request) return null
    if (request.depth === 1 || request.parentId !== null) {
      throw new ApiError(409, "SUBTASK_PAID_WORK_FORBIDDEN", "Согласование платных работ запрещено для подзадач.")
    }
    // Документ можно приложить и до признака: согласование создаётся при первом действии.
    const approval = await prisma.paidWorkApproval.upsert({
      where: { requestId },
      create: { requestId },
      update: {},
      select: { id: true },
    })
    const stored = await saveFile({
      data: file,
      originalName: file.name,
      ownerKind: PAID_WORK_FILE_OWNER,
      ownerId: approval.id,
      purpose: kind,
      uploadedById: actor.id,
      policy: paidWorkDocumentPolicy(kind),
      idempotencyKey,
    })
    const findExisting = () => prisma.paidWorkDocument.findUnique({ where: { fileId: stored.id }, select: { id: true } })
    // Повтор загрузки с тем же ключом (обрыв связи): файл и документ уже есть, дубля нет.
    const existing = await findExisting()
    if (existing) return { documentId: existing.id, replayed: true }
    try {
      const documentId = await prisma.$transaction(async (tx) => {
        const document = await tx.paidWorkDocument.create({
          data: { approvalId: approval.id, kind, fileId: stored.id, uploadedById: actor.id },
          select: { id: true },
        })
        const event = await tx.paidWorkEvent.create({
          data: {
            approvalId: approval.id,
            type: "DOCUMENT_ADDED",
            actorId: actor.id,
            comment: `${PAID_WORK_DOCUMENT_LABELS[kind]}: ${stored.originalName}`,
            metadata: { kind, documentId: document.id, fileId: stored.id },
          },
          select: { id: true },
        })
        await recordPaidWorkHistory(tx, {
          requestId,
          actorId: actor.id,
          action: "document",
          paidWorkEventId: event.id,
          from: request.paidWorkStatus,
          to: request.paidWorkStatus,
          reason: null,
          meta,
          after: { documentKind: kind, fileId: stored.id },
          payload: { documentKind: kind },
        })
        return document.id
      })
      return { documentId, replayed: false }
    } catch (error) {
      if (isUniqueViolation(error)) {
        const raced = await findExisting()
        if (raced) return { documentId: raced.id, replayed: true }
      }
      // Без ключа повтора файл больше никому не нужен; с ключом его подхватит повторная отправка.
      if (!idempotencyKey) await deleteFile(stored.id).catch(() => undefined)
      throw error
    }
  },
  logError(message, fields) {
    log.error(message, fields)
  },
}

export const paidWorkHandlers = createPaidWorkHandlers(paidWorkProductionDeps)
