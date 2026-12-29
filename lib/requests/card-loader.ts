import { stat } from "node:fs/promises"
import path from "node:path"
import { canSeeRequest, loadRequestScope, requestWhereForScope, type RequestScope } from "@/lib/access/requests"
import { getCapability } from "@/lib/capabilities"
import { fileUrl } from "@/lib/files"
import { thumbnailUrl } from "@/lib/files/thumbnails"
import { resolveUploadPath } from "@/lib/file-storage"
import { PAID_WORK_DOCUMENT_LABELS, type PaidWorkDocumentKindValue } from "@/lib/paid-works/documents"
import { prisma } from "@/lib/prisma"
import { serializeRequest } from "@/lib/request-serializers"
import { aggregateSubtaskProgress, toTenantProgress, type TenantProgress } from "@/lib/requests/subtasks"
import {
  collectEventUserIds,
  requestCardPermissions,
  requestHistory,
  requestPaidWork,
  requestResult,
  staffRequestHistory,
  tenantPaidWorkSummary,
  toCardPerson,
  type CardEvent,
  type CardPerson,
  type EnrichedRequestAttachment,
  type RequestAttachmentSource,
  type RequestCardPermissions,
  type RequestMailLinkItem,
  type RequestPaidWorkDocumentItem,
  type RequestPhotoItem,
  type RequestPhotoReport,
  type SignatureRef,
  type StaffPaidWorkEventRef,
} from "@/lib/requests/card"
import { isStaffRole } from "@/lib/role-policy"

// Карточка заявки для GET /api/requests/[id] и ответов на действия с ней: заявка, фотоотчёт /employee,
// вложения/материалы, (для договорного отдела и ADMIN) материалы согласования и связанные письма,
// подробная история действий для персонала УК и безопасная проекция для арендатора.
// Невидимая заявка — null (маршрут отвечает 404).

export type CardViewer = { id: string; role: string; departmentId: string | null }

const userSelect = { id: true, firstName: true, lastName: true, email: true, role: true } as const
const personSelect = { id: true, firstName: true, lastName: true, role: true } as const

const cardInclude = {
  author: { select: userSelect },
  assignedTo: { select: { ...userSelect, departmentId: true } },
  department: { select: { id: true, name: true } },
  premise: { include: { building: { select: { id: true, name: true, address: true, landlordId: true } } } },
  workType: { select: { id: true, name: true, photosBeforeRequired: true, photosAfterRequired: true } },
  comments: { include: { user: { select: userSelect } }, orderBy: { createdAt: "asc" } },
  attachments: { orderBy: { createdAt: "asc" } },
  parent: { select: { id: true, departmentId: true, authorId: true, assignedToId: true } },
  participants: { select: { userId: true } },
  // Только нефинансовые поля согласования: суммы и документы загружаются отдельно и строго по правам.
  paidWork: { select: { id: true, conditions: true, decidedAt: true, paidAt: true, declineReason: true, permitReason: true } },
} as const

async function defaultReadAttachmentSize(fileUrlValue: string): Promise<number | null> {
  try {
    const storedMatch = /^\/api\/files\/([^/?#]+)/.exec(fileUrlValue)
    if (storedMatch?.[1]) {
      const row = await prisma.storedFile.findUnique({
        where: { id: decodeURIComponent(storedMatch[1]) },
        select: { size: true },
      })
      return typeof row?.size === "number" ? row.size : null
    }
    const cleanUrl = fileUrlValue.split(/[?#]/, 1)[0] ?? fileUrlValue
    const filename = path.basename(cleanUrl)
    if (!filename || filename === "." || filename === "/") return null
    const stats = await stat(resolveUploadPath(filename))
    return Number.isFinite(stats.size) ? stats.size : null
  } catch {
    return null
  }
}

const NON_FINANCIAL_PAID_WORK_EVENTS = [
  "REQUIRED",
  "INCLUDED",
  "APPROVED",
  "PAYMENT_RECORDED",
  "PERMITTED_BEFORE_PAYMENT",
  "DECLINED",
] as const

type LoaderEnv = NodeJS.ProcessEnv | Record<string, string | undefined>

export type RequestCardLoaderDeps = {
  db?: typeof prisma
  loadScope?: (viewer: CardViewer, options?: { env?: LoaderEnv }) => Promise<RequestScope>
  readAttachmentSize?: (fileUrl: string) => Promise<number | null>
}

export function createLoadRequestCard(deps: RequestCardLoaderDeps = {}) {
  const db = deps.db ?? prisma
  const loadScope = deps.loadScope ?? loadRequestScope
  const readAttachmentSize = deps.readAttachmentSize ?? defaultReadAttachmentSize

  return async function loadRequestCardImpl(id: string, viewer: CardViewer, env: LoaderEnv = process.env) {
    const scope = await loadScope(viewer, { env })
    const found = await db.request.findFirst({
      where: { AND: [{ id }, requestWhereForScope(viewer, scope)] },
      include: cardInclude,
    })
    if (!found) return null
    if ((viewer.role === "TENANT" || viewer.role === "LANDLORD") && found.parentId != null) return null
    if (!canSeeRequest(viewer, found, scope)) return null

    const permissions = requestCardPermissions({ request: found, actor: viewer, scope, env })
    const staff = isStaffRole(viewer.role)
    const subtasksEnabled = getCapability("requestSubtasks", env).enabled
    const isTenantRoot = viewer.role === "TENANT" && found.depth === 0 && found.parentId == null

    const [rawEvents, rawPhotos, mailLinksRaw, paidWorkExtra, tenantSubtasksRaw] = await Promise.all([
      db.requestEvent.findMany({
        where: { requestId: id },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          actorId: true,
          action: true,
          fromStatus: true,
          toStatus: true,
          payload: true,
          idempotencyKey: true,
          createdAt: true,
          actor: { select: personSelect },
        },
      }),
      staff
        ? db.requestPhoto.findMany({
            where: { requestId: id },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            select: {
              id: true,
              stage: true,
              fileId: true,
              uploadedById: true,
              completionKey: true,
              signerName: true,
              createdAt: true,
            },
          })
        : Promise.resolve([]),
      permissions.canViewMail
        ? db.mailLink.findMany({
            where: { requestId: id, message: { state: "COMPLETE" } },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            select: {
              id: true,
              messageId: true,
              createdAt: true,
              message: { select: { id: true, subject: true, receivedAt: true, sentAt: true } },
            },
          })
        : Promise.resolve([]),
      staff && found.paidWork
        ? Promise.all([
            db.paidWorkEvent.findMany({
              where: {
                approvalId: found.paidWork.id,
                ...(permissions.canManagePaidWork ? {} : { type: { in: [...NON_FINANCIAL_PAID_WORK_EVENTS] } }),
              },
              orderBy: [{ createdAt: "asc" }, { id: "asc" }],
              select: {
                id: true,
                type: true,
                fromStatus: true,
                toStatus: true,
                comment: true,
                actor: { select: personSelect },
              },
            }),
            permissions.canManagePaidWork
              ? db.paidWorkDocument.findMany({
                  where: { approvalId: found.paidWork.id, file: { status: "READY" } },
                  orderBy: [{ createdAt: "asc" }, { id: "asc" }],
                  select: {
                    id: true,
                    kind: true,
                    createdAt: true,
                    file: {
                      select: {
                        id: true,
                        originalName: true,
                        mime: true,
                        size: true,
                        uploadedBy: { select: personSelect },
                      },
                    },
                  },
                })
              : Promise.resolve([]),
          ])
        : Promise.resolve([[], []] as const),
      subtasksEnabled && isTenantRoot
        ? db.request.findMany({
            where: { parentId: id },
            select: { status: true, slaDeadline: true },
          })
        : Promise.resolve(null),
    ])

    const [paidWorkEventsRaw, paidWorkDocumentsRaw] = paidWorkExtra
    const tenantProgress: TenantProgress | undefined =
      subtasksEnabled && isTenantRoot && tenantSubtasksRaw
        ? toTenantProgress(aggregateSubtaskProgress(tenantSubtasksRaw))
        : undefined

    const events: CardEvent[] = rawEvents.map((event) => ({
      id: event.id,
      actorId: event.actorId,
      actor: toCardPerson(event.actor),
      action: event.action,
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      payload: event.payload,
      idempotencyKey: event.idempotencyKey,
      createdAt: event.createdAt,
    }))

    // Фотоотчёт /employee: подгружаем только готовые файлы (StoredFile READY) на любом статусе заявки.
    const photoFiles =
      staff && rawPhotos.length > 0
        ? await db.storedFile.findMany({
            where: { id: { in: rawPhotos.map((row) => row.fileId) }, status: "READY" },
            select: { id: true, originalName: true, mime: true, size: true, uploadedById: true },
          })
        : []
    const readyFileById = new Map(photoFiles.map((file) => [file.id, file]))

    // Собираем все ID пользователей из событий и фото, чтобы разрешить имена одним запросом.
    const usersById: Record<string, CardPerson> = {}
    const registerPerson = (person: CardPerson | null) => {
      if (person) usersById[person.id] = person
    }
    registerPerson(toCardPerson(found.author))
    registerPerson(toCardPerson(found.assignedTo))
    for (const event of events) registerPerson(event.actor ?? null)
    for (const pwEvent of paidWorkEventsRaw) registerPerson(toCardPerson(pwEvent.actor))

    if (staff) {
      const missingIds = new Set<string>()
      for (const userId of collectEventUserIds(events)) {
        if (!usersById[userId]) missingIds.add(userId)
      }
      for (const photo of rawPhotos) {
        const file = readyFileById.get(photo.fileId)
        const uploaderId = photo.uploadedById ?? file?.uploadedById ?? null
        if (uploaderId && !usersById[uploaderId]) missingIds.add(uploaderId)
      }
      if (missingIds.size > 0) {
        const resolvedUsers = await db.user.findMany({
          where: { id: { in: [...missingIds] } },
          select: personSelect,
        })
        for (const user of resolvedUsers) registerPerson(toCardPerson(user))
      }
    }

    let photoReport: RequestPhotoReport | undefined
    const signatures: SignatureRef[] = []
    const photoRefsForHistory: Array<{ id: string; stage: "before" | "after"; createdAt: Date; uploadedBy: CardPerson | null }> = []

    if (staff) {
      const before: RequestPhotoItem[] = []
      const after: RequestPhotoItem[] = []
      for (const row of rawPhotos) {
        const file = readyFileById.get(row.fileId)
        if (!file) continue
        if (row.stage === "SIGNATURE") {
          signatures.push({
            completionKey: row.completionKey,
            signerName: row.signerName,
            url: fileUrl(file.id),
          })
          continue
        }
        const stage = row.stage === "BEFORE" ? "before" : "after"
        const uploaderId = row.uploadedById ?? file.uploadedById ?? null
        const uploadedBy = uploaderId ? (usersById[uploaderId] ?? null) : null
        const item: RequestPhotoItem = {
          id: row.id,
          stage,
          url: fileUrl(file.id),
          thumbnailUrl: thumbnailUrl(file.id),
          fileName: file.originalName || `${stage === "before" ? "до" : "после"}-${row.id.slice(-4)}.jpg`,
          mime: file.mime,
          size: file.size,
          createdAt: row.createdAt.toISOString(),
          uploadedBy,
        }
        if (stage === "before") before.push(item)
        else after.push(item)
        photoRefsForHistory.push({ id: row.id, stage, createdAt: row.createdAt, uploadedBy })
      }
      photoReport = {
        before,
        after,
        required: {
          before: Boolean(found.workType?.photosBeforeRequired),
          after: Boolean(found.workType?.photosAfterRequired),
          workTypeName: found.workType?.name ?? null,
        },
      }
    }

    // Обогащаем вложения заявки размером с диска (без миграции БД) и источником/автором.
    const serialized = serializeRequest(found)
    const attachmentEventById = new Map<string, { actor: CardPerson | null; size: number | null }>()
    let createdFromMail = false
    for (const event of events) {
      if (
        (event.action === "CREATE" || event.action === "create") &&
        event.payload &&
        typeof event.payload === "object" &&
        (event.payload as Record<string, unknown>).source === "mail"
      ) {
        createdFromMail = true
      }
      if (event.action === "attachment_added" && event.payload && typeof event.payload === "object") {
        const payloadObj = event.payload as Record<string, unknown>
        const attachmentId = typeof payloadObj.attachmentId === "string" ? payloadObj.attachmentId : null
        if (attachmentId) {
          attachmentEventById.set(attachmentId, {
            actor: event.actor ?? (event.actorId ? (usersById[event.actorId] ?? null) : null),
            size: typeof payloadObj.size === "number" && Number.isFinite(payloadObj.size) ? payloadObj.size : null,
          })
        }
      }
    }
    if (!createdFromMail && mailLinksRaw.length > 0) {
      createdFromMail = mailLinksRaw.some(
        (link) => Math.abs(link.createdAt.getTime() - found.createdAt.getTime()) <= 15_000,
      )
    }

    const authorPerson = toCardPerson(found.author)
    const enrichedAttachments: EnrichedRequestAttachment[] = await Promise.all(
      serialized.attachments.map(async (item, index) => {
        const rawAttachment = found.attachments[index]
        const eventMeta = attachmentEventById.get(item.id)
        const size = eventMeta?.size ?? (rawAttachment ? await readAttachmentSize(rawAttachment.fileUrl) : null)
        if (!staff) {
          return { ...item, size }
        }
        let uploadedBy: CardPerson | null = eventMeta?.actor ?? null
        let source: RequestAttachmentSource = "unknown"
        let sourceLabel = "Вложение заявки"
        if (eventMeta?.actor) {
          source = eventMeta.actor.role === "TENANT" ? "author" : "staff"
          sourceLabel = eventMeta.actor.roleLabel ?? (source === "author" ? "Арендатор" : "Сотрудник УК")
        } else if (rawAttachment) {
          const diffMs = Math.abs(rawAttachment.createdAt.getTime() - found.createdAt.getTime())
          if (createdFromMail && diffMs <= 15_000) {
            source = "mail"
            sourceLabel = "Из письма"
            uploadedBy = authorPerson
          } else if (diffMs <= 60_000 && authorPerson) {
            source = authorPerson.role === "TENANT" ? "author" : "staff"
            sourceLabel = authorPerson.roleLabel ?? (source === "author" ? "Арендатор" : "Сотрудник УК")
            uploadedBy = authorPerson
          }
        }
        return {
          ...item,
          size,
          uploadedBy,
          source,
          sourceLabel,
        }
      }),
    )

    const paidWorkEventsById: Record<string, StaffPaidWorkEventRef> = {}
    for (const pwEvent of paidWorkEventsRaw) {
      paidWorkEventsById[pwEvent.id] = {
        id: pwEvent.id,
        type: pwEvent.type,
        fromStatus: pwEvent.fromStatus,
        toStatus: pwEvent.toStatus,
        comment: pwEvent.comment,
        actor: toCardPerson(pwEvent.actor),
      }
    }

    const paidWorkDocuments: RequestPaidWorkDocumentItem[] | undefined = permissions.canManagePaidWork
      ? paidWorkDocumentsRaw.map((doc) => ({
          id: doc.id,
          kind: doc.kind as PaidWorkDocumentKindValue,
          kindLabel: PAID_WORK_DOCUMENT_LABELS[doc.kind as PaidWorkDocumentKindValue] ?? "Документ",
          fileName: doc.file.originalName,
          mime: doc.file.mime,
          size: doc.file.size,
          url: fileUrl(doc.file.id),
          uploadedBy: toCardPerson(doc.file.uploadedBy),
          createdAt: doc.createdAt.toISOString(),
        }))
      : undefined

    const mailLinks: RequestMailLinkItem[] | undefined = permissions.canViewMail
      ? mailLinksRaw.map((link) => {
          const received = link.message.sentAt ?? link.message.receivedAt
          return {
            id: link.id,
            messageId: link.messageId,
            subject: link.message.subject?.trim() || "(без темы)",
            receivedAt: received.toISOString(),
            href: `/admin/mail/queue?message=${encodeURIComponent(link.messageId)}`,
          }
        })
      : undefined

    const history = staff
      ? staffRequestHistory({
          request: { createdAt: found.createdAt, author: authorPerson, isPlanned: found.isPlanned },
          events,
          usersById,
          paidWorkEventsById,
          signatures,
          photos: photoRefsForHistory,
          canManagePaidWork: permissions.canManagePaidWork,
        })
      : requestHistory(events)

    const result = requestResult(found, events, staff ? { signatures } : undefined)

    const responsePermissions: RequestCardPermissions = staff
      ? permissions
      : {
          canCancel: permissions.canCancel,
          canRate: permissions.canRate,
          canManagePaidWork: permissions.canManagePaidWork,
        }

    return {
      ...serialized,
      attachments: enrichedAttachments,
      ...(photoReport ? { photoReport } : {}),
      history,
      result,
      permissions: responsePermissions,
      // Полная картина и материалы согласования — только договорному отделу и ADMIN;
      // остальным ролям финансовые документы и суммы не отдаются.
      paidWork: permissions.canManagePaidWork ? requestPaidWork(found) : null,
      ...(paidWorkDocuments !== undefined ? { paidWorkDocuments } : {}),
      ...(mailLinks !== undefined ? { mailLinks } : {}),
      paidWorkSummary: viewer.role === "TENANT" ? tenantPaidWorkSummary(found.paidWorkStatus, found.paidWork) : null,
      // Для TENANT — строго без подзадач, участников и зависимостей; только безопасный прогресс { done, total } | null.
      ...(tenantProgress !== undefined ? { tenantProgress } : {}),
    }
  }
}

export const loadRequestCard = createLoadRequestCard()

export type RequestCard = NonNullable<Awaited<ReturnType<typeof loadRequestCard>>>
