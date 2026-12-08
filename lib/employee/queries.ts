import { prisma } from "@/lib/prisma"
import { getCapability } from "@/lib/capabilities"
import { getRequestCategoryLabel } from "@/lib/labels"
import { PAID_WORK_ASSIGNEE_SELECT, paidWorkForAssignee, type PaidWorkForAssignee } from "@/lib/paid-works/status"
import { activeReturn, buildHistory, lastResult, type HistoryEvent, type HistoryItem, type TaskResult } from "./history"
import { listSavedPhotos, type SavedPhoto } from "./photos-store"
import type { TaskListItem } from "./tasks"

/**
 * Чтение заданий для кабинета сотрудника. Сотрудник видит только заявки, назначенные ему сейчас
 * (interfaces/01-platform.md, раздел 1); чужая заявка по прямой ссылке — 404, а не 403.
 * После PR-3 чата 1 фильтр заменяется на requestAccessWhere(actor) и assertCanAccess.
 */

export type EmployeeTaskCard = TaskListItem & {
  workType: string
  description: string
  isPlanned: boolean
  photoRule: { photosBeforeRequired: boolean; photosAfterRequired: boolean } | null
  /** Внешний объект (ТЗ 3.1, 3.4): заявка без помещения, место — адрес из заявки. */
  external: { address: string; note: string } | null
  building: { name: string; address: string }
  floor: number | null
  premise: string
  /** Арендатор помещения или внешний заказчик из обращения (ТЗ 3.2.1). */
  customer: { label: "Арендатор" | "Заказчик"; name: string } | null
  /** Контакт на объекте — не исполнитель: из обращения, автор-арендатор или арендатор помещения. */
  contact: { name: string; phone: string; source: "inquiry" | "author" | "tenant" } | null
  attachments: Array<{ id: string; fileName: string; url: string; kind: "image" | "document" }>
  photos: { before: SavedPhoto[]; after: SavedPhoto[] }
  /** Решение по платным работам для исполнителя, без сумм (ТЗ 3.4.3); null — работы по договору. */
  paidWork: (PaidWorkForAssignee & { blocksWork: boolean }) | null
  history: HistoryItem[]
  result: TaskResult | null
  returnReason: string | null
  /** Начало действующей доработки: фото «после» с этого времени — новые (решение PM 06.11). */
  reworkSince: Date | null
}

export type EmployeeTaskRow = TaskListItem & {
  workType: string
  buildingName: string
  floor: number | null
  premise: string
  tenantName: string | null
  /**
   * Внешний объект (ТЗ 3.1, 3.4): заявка пришла по внешнему обращению или без помещения УК.
   * Считается на сервере, чтобы UI не угадывал по пустому помещению (п. 5.8 handoff).
   */
  isExternal: boolean
  attachmentCount: number
}

function personName(user: { firstName: string; lastName: string } | null | undefined): string {
  if (!user) return ""
  return `${user.firstName} ${user.lastName}`.trim()
}

function premiseLabel(premise: { number: string; title: string }): string {
  return premise.title ? `${premise.number} · ${premise.title}` : premise.number
}

type Person = { firstName: string; lastName: string }
type Tenant = Person & { companyName: string | null; phone: string }
type Inquiry = { name: string; phone: string; organization: string | null }

/** Арендатор помещения или, у внешней заявки, заказчик из обращения (ТЗ 3.2.1). */
export function pickCustomer(input: { tenant: Tenant | null; inquiry: Inquiry | null }): EmployeeTaskCard["customer"] {
  if (input.tenant) return { label: "Арендатор", name: input.tenant.companyName || personName(input.tenant) }
  if (input.inquiry) return { label: "Заказчик", name: input.inquiry.organization || input.inquiry.name }
  return null
}

/**
 * Контакт на объекте (ТЗ 3.2.1). Контакты на заявке не хранятся (решение чатов 2 и 3 от 06.10): берём из
 * обращения, затем автора-арендатора, затем арендатора помещения. Исполнитель контактом не бывает.
 */
export function pickContact(input: {
  inquiry: Inquiry | null
  author: Person & { phone: string; role: string }
  tenant: Tenant | null
}): EmployeeTaskCard["contact"] {
  if (input.inquiry) return { name: input.inquiry.name, phone: input.inquiry.phone, source: "inquiry" }
  if (input.author.role === "TENANT") return { name: personName(input.author), phone: input.author.phone, source: "author" }
  if (input.tenant) {
    const name = personName(input.tenant)
    return { name: input.tenant.companyName ? `${name}, ${input.tenant.companyName}` : name, phone: input.tenant.phone, source: "tenant" }
  }
  return null
}

// История на карточке — последние HISTORY_LIMIT событий: у длинной истории пропадают самые старые, а не
// новые, на которых держатся «Результат» и причина возврата.
export const HISTORY_LIMIT = 300

export async function listAssignedTasks(userId: string): Promise<EmployeeTaskRow[]> {
  const rows = await prisma.request.findMany({
    where: { assignedToId: userId },
    orderBy: { slaDeadline: "asc" },
    take: 200,
    select: {
      id: true,
      number: true,
      subject: true,
      status: true,
      priority: true,
      type: true,
      slaDeadline: true,
      createdAt: true,
      workType: { select: { name: true } },
      externalAddress: true,
      inquiry: { select: { scope: true } },
      premise: {
        select: {
          number: true,
          title: true,
          floor: true,
          building: { select: { name: true } },
          tenant: { select: { firstName: true, lastName: true, companyName: true } },
        },
      },
      _count: { select: { attachments: true } },
    },
  })

  return rows.map((row) => ({
    id: row.id,
    number: row.number,
    subject: row.subject,
    status: row.status,
    priority: row.priority,
    deadline: row.slaDeadline,
    createdAt: row.createdAt,
    workType: row.workType?.name ?? getRequestCategoryLabel(row.type),
    // Внешняя заявка (#11) идёт без помещения: вместо здания показываем адрес из заявки.
    buildingName: row.premise?.building.name ?? row.externalAddress,
    floor: row.premise?.floor ?? null,
    premise: row.premise ? premiseLabel(row.premise) : "",
    tenantName: row.premise?.tenant ? row.premise.tenant.companyName || personName(row.premise.tenant) : null,
    isExternal: !row.premise || row.inquiry?.scope === "EXTERNAL" || row.externalAddress.trim() !== "",
    attachmentCount: row._count.attachments,
  }))
}

// Вложение Этапа 1 хранит путь с расширением, которое выбрал сервер по типу файла (lib/file-storage.ts):
// превью показываем только для изображений, документ остаётся ссылкой.
const IMAGE_EXTENSIONS = /\.(jpe?g|png|webp)$/i

export function attachmentKind(fileUrl: string): "image" | "document" {
  return IMAGE_EXTENSIONS.test(fileUrl) ? "image" : "document"
}

// Платные работы ждут решения договорного отдела: начать, возобновить и завершить нельзя (ТЗ 3.4.3, guard чата 2).
const PAID_ROUTE_OPEN = new Set(["PENDING", "AWAITING_PAYMENT"])

export async function getAssignedTask(userId: string, id: string): Promise<EmployeeTaskCard | null> {
  const row = await prisma.request.findFirst({
    where: { id, assignedToId: userId },
    select: {
      id: true,
      number: true,
      subject: true,
      description: true,
      status: true,
      priority: true,
      type: true,
      isPlanned: true,
      slaDeadline: true,
      workType: { select: { name: true, photosBeforeRequired: true, photosAfterRequired: true } },
      createdAt: true,
      externalAddress: true,
      externalAddressNote: true,
      premise: {
        select: {
          number: true,
          title: true,
          floor: true,
          building: { select: { name: true, address: true } },
          tenant: { select: { firstName: true, lastName: true, companyName: true, phone: true } },
        },
      },
      inquiry: { select: { name: true, phone: true, organization: true } },
      paidWorkStatus: true,
      paidWork: { select: PAID_WORK_ASSIGNEE_SELECT },
      author: { select: { firstName: true, lastName: true, phone: true, role: true } },
      attachments: { orderBy: { createdAt: "asc" }, select: { id: true, fileName: true, fileUrl: true } },
      comments: {
        orderBy: { createdAt: "asc" },
        select: { id: true, userId: true, comment: true, createdAt: true, user: { select: { firstName: true, lastName: true } } },
      },
      events: {
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: HISTORY_LIMIT,
        select: {
          id: true,
          actorId: true,
          action: true,
          toStatus: true,
          payload: true,
          idempotencyKey: true,
          createdAt: true,
          actor: { select: { firstName: true, lastName: true } },
        },
      },
    },
  })
  if (!row) return null

  const photos = await listSavedPhotos(row.id)
  const events: HistoryEvent[] = [...row.events].reverse().map((event) => ({
    id: event.id,
    actorId: event.actorId,
    action: event.action,
    toStatus: event.toStatus,
    payload: event.payload,
    idempotencyKey: event.idempotencyKey,
    createdAt: event.createdAt,
    actorName: personName(event.actor),
  }))
  // Имена исполнителей из событий назначения: «Назначен исполнитель: Иванов Иван».
  const assigneeIds = [
    ...new Set(
      events
        .filter((event) => event.action === "assign")
        .map((event) => (event.payload as { assigneeId?: unknown } | null)?.assigneeId)
        .filter((value): value is string => typeof value === "string"),
    ),
  ]
  const assignees = assigneeIds.length
    ? await prisma.user.findMany({ where: { id: { in: assigneeIds } }, select: { id: true, firstName: true, lastName: true } })
    : []
  const comments = row.comments.map((comment) => ({
    id: comment.id,
    author: comment.userId === userId ? "Вы" : personName(comment.user),
    text: comment.comment,
    at: comment.createdAt,
  }))
  const paidWork = paidWorkForAssignee(row.paidWorkStatus ?? "NOT_REQUIRED", row.paidWork)
  const tenant = row.premise?.tenant ?? null
  const rework = activeReturn(events, row.status)

  return {
    id: row.id,
    number: row.number,
    subject: row.subject,
    description: row.description,
    status: row.status,
    priority: row.priority,
    deadline: row.slaDeadline,
    createdAt: row.createdAt,
    isPlanned: row.isPlanned,
    workType: row.workType?.name ?? getRequestCategoryLabel(row.type),
    photoRule: row.workType
      ? { photosBeforeRequired: row.workType.photosBeforeRequired, photosAfterRequired: row.workType.photosAfterRequired }
      : null,
    // Внешняя заявка (#11) идёт без помещения: вместо здания — адрес и уточнение из заявки.
    external: row.premise ? null : { address: row.externalAddress, note: row.externalAddressNote },
    building: row.premise?.building ?? { name: row.externalAddress, address: row.externalAddressNote },
    floor: row.premise?.floor ?? null,
    premise: row.premise ? premiseLabel(row.premise) : "",
    customer: pickCustomer({ tenant, inquiry: row.inquiry }),
    contact: pickContact({ inquiry: row.inquiry, author: row.author, tenant }),
    attachments: row.attachments.map((file) => ({
      id: file.id,
      fileName: file.fileName,
      url: `/api/requests/${row.id}/attachments/${file.id}`,
      kind: attachmentKind(file.fileUrl),
    })),
    photos: {
      before: photos.filter((photo) => photo.stage === "before"),
      after: photos.filter((photo) => photo.stage === "after"),
    },
    paidWork: paidWork.isPaid
      ? { ...paidWork, blocksWork: getCapability("paidWorks").enabled && PAID_ROUTE_OPEN.has(paidWork.status) }
      : null,
    history: buildHistory({
      createdAt: row.createdAt,
      events,
      comments,
      names: Object.fromEntries(assignees.map((user) => [user.id, `${user.lastName} ${user.firstName}`.trim()])),
      selfId: userId,
    }),
    result: lastResult(
      events,
      photos.filter((photo) => photo.stage === "signature"),
    ),
    returnReason: rework?.reason ?? null,
    reworkSince: rework?.at ?? null,
  }
}
