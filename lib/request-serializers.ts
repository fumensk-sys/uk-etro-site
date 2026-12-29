import { getRequestAttachmentUrl } from "@/lib/request-attachments"
import type {
  Request as PrismaRequest,
  RequestComment,
  RequestAttachment,
  User,
  Premise,
  Building,
  RequestPriority,
  RequestStatus,
} from "@prisma/client"

type RequestWithRelations = Omit<PrismaRequest, "number" | "parentId" | "depth" | "subtaskSeq" | "blockedAt"> & {
  number?: number | null
  parentId?: string | null
  depth?: number
  subtaskSeq?: number | null
  blockedAt?: Date | null
  author?: Pick<User, "id" | "firstName" | "lastName" | "email" | "role"> | null
  assignedTo?: Pick<User, "id" | "firstName" | "lastName" | "email" | "role"> | null
  department?: { id: string; name: string } | null
  premise?: (Premise & {
    building?: Pick<Building, "id" | "name" | "address"> | null
  }) | null
  comments?: (RequestComment & {
    user?: Pick<User, "id" | "firstName" | "lastName" | "email" | "role"> | null
  })[]
  attachments?: RequestAttachment[]
}

function toUiPriority(priority: RequestPriority) {
  return priority.toLowerCase()
}

function toUiStatus(status: RequestStatus) {
  return status.toLowerCase()
}

// Вложение Этапа 1 хранит путь с расширением, которое сервер выбрал по типу файла
// (lib/file-storage.ts): по нему отличаем фото от документа, не читая файл.
const DOCUMENT_EXTENSIONS = /\.(pdf|docx?|xlsx?|pptx?|csv)$/i

const ATTACHMENT_MIME_BY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  csv: "text/csv",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
}

export function attachmentKind(fileUrl: string): "image" | "document" {
  return DOCUMENT_EXTENSIONS.test(fileUrl) ? "document" : "image"
}

export function attachmentMimeType(fileUrl: string, fileName?: string): string | null {
  const fromUrl = /\.([a-z0-9]+)(?:\?|$)/i.exec(fileUrl)?.[1]?.toLowerCase()
  if (fromUrl && ATTACHMENT_MIME_BY_EXT[fromUrl]) return ATTACHMENT_MIME_BY_EXT[fromUrl]
  const fromName = fileName ? /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase() : undefined
  if (fromName && ATTACHMENT_MIME_BY_EXT[fromName]) return ATTACHMENT_MIME_BY_EXT[fromName]
  return null
}

function getUserName(user?: Pick<User, "firstName" | "lastName"> | null) {
  if (!user) return null
  return `${user.firstName} ${user.lastName}`.trim()
}

export function serializeRequest(request: RequestWithRelations) {
  return {
    id: request.id,
    number: typeof request.number === "number" ? request.number : null,
    subject: request.subject,
    title: request.subject,
    description: request.description,
    type: request.type,
    category: request.type,
    priority: toUiPriority(request.priority),
    status: toUiStatus(request.status),
    isPlanned: request.isPlanned,
    recurrence: request.recurrence,
    createdAt: request.createdAt.toISOString(),
    slaDeadline: request.slaDeadline.toISOString(),
    completedAt: request.completedAt?.toISOString() ?? null,
    rating: request.rating,
    ratingComment: request.ratingComment,
    ratedAt: request.ratedAt?.toISOString() ?? null,
    authorId: request.authorId,
    assignedToId: request.assignedToId,
    authorName: getUserName(request.author),
    assignedToName: getUserName(request.assignedTo),
    departmentId: request.departmentId ?? null,
    departmentName: request.department?.name ?? null,
    premiseId: request.premiseId,
    // Внешняя заявка (ТЗ 3.4) — адрес объекта заказчика вместо помещения
    externalAddress: request.externalAddress ?? "",
    externalAddressNote: request.externalAddressNote ?? "",
    premise: request.premise
      ? {
          id: request.premise.id,
          number: request.premise.number,
          floor: request.premise.floor,
          area: request.premise.area,
          status: request.premise.status.toLowerCase(),
          // Арендная ставка в карточку заявки не попадает: её видят мастер и арендатор (аудит 3.7, ТЗ 2.4).
          buildingId: request.premise.buildingId,
          title: request.premise.building
            ? `${request.premise.building.name}, помещение ${request.premise.number}`
            : `Помещение ${request.premise.number}`,
          address: request.premise.building?.address ?? "",
          building: request.premise.building
            ? {
                id: request.premise.building.id,
                name: request.premise.building.name,
                address: request.premise.building.address,
              }
            : null,
        }
      : null,
    attachments:
      request.attachments?.map((attachment) => ({
        id: attachment.id,
        fileUrl: getRequestAttachmentUrl(request.id, attachment.id),
        fileName: attachment.fileName,
        kind: attachmentKind(attachment.fileUrl),
        mimeType: attachmentMimeType(attachment.fileUrl, attachment.fileName),
        createdAt: attachment.createdAt.toISOString(),
      })) ?? [],
    comments:
      request.comments?.map((comment) => ({
        id: comment.id,
        comment: comment.comment,
        createdAt: comment.createdAt.toISOString(),
        userId: comment.userId,
        userName: getUserName(comment.user) ?? "Пользователь",
        userRole: comment.user?.role ?? null,
        user: comment.user
          ? {
              id: comment.user.id,
              firstName: comment.user.firstName,
              lastName: comment.user.lastName,
              // E-mail автора комментария не раскрывается другим участникам заявки (аудит 3.7).
              role: comment.user.role,
            }
          : null,
      })) ?? [],
  }
}
