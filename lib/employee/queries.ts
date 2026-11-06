import { prisma } from "@/lib/prisma"
import { getRequestCategoryLabel } from "@/lib/labels"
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
  building: { name: string; address: string }
  floor: number | null
  premise: string
  tenant: { name: string; company: string } | null
  author: { name: string; phone: string } | null
  attachments: Array<{ id: string; fileName: string; url: string }>
  comments: Array<{ id: string; author: string; text: string; at: Date }>
}

export type EmployeeTaskRow = TaskListItem & {
  workType: string
  buildingName: string
  floor: number | null
  premise: string
  tenantName: string | null
  attachmentCount: number
}

function personName(user: { firstName: string; lastName: string } | null | undefined): string {
  if (!user) return ""
  return `${user.firstName} ${user.lastName}`.trim()
}

function premiseLabel(premise: { number: string; title: string }): string {
  return premise.title ? `${premise.number} · ${premise.title}` : premise.number
}

export async function listAssignedTasks(userId: string): Promise<EmployeeTaskRow[]> {
  const rows = await prisma.request.findMany({
    where: { assignedToId: userId },
    orderBy: { slaDeadline: "asc" },
    take: 200,
    select: {
      id: true,
      subject: true,
      status: true,
      priority: true,
      type: true,
      slaDeadline: true,
      createdAt: true,
      workType: { select: { name: true } },
      externalAddress: true,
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
    number: row.id,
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
    attachmentCount: row._count.attachments,
  }))
}

export async function getAssignedTask(userId: string, id: string): Promise<EmployeeTaskCard | null> {
  const row = await prisma.request.findFirst({
    where: { id, assignedToId: userId },
    select: {
      id: true,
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
          tenant: { select: { firstName: true, lastName: true, companyName: true } },
        },
      },
      author: { select: { firstName: true, lastName: true, phone: true, role: true } },
      attachments: { orderBy: { createdAt: "asc" }, select: { id: true, fileName: true } },
      comments: {
        orderBy: { createdAt: "asc" },
        select: { id: true, comment: true, createdAt: true, user: { select: { firstName: true, lastName: true } } },
      },
    },
  })
  if (!row) return null

  return {
    id: row.id,
    number: row.id,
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
    // Внешняя заявка (#11) идёт без помещения: вместо здания показываем адрес и примечание из заявки.
    building: row.premise?.building ?? { name: row.externalAddress, address: row.externalAddressNote },
    floor: row.premise?.floor ?? null,
    premise: row.premise ? premiseLabel(row.premise) : "",
    tenant: row.premise?.tenant
      ? { name: personName(row.premise.tenant), company: row.premise.tenant.companyName }
      : null,
    // Контакт на объекте (поле заявки) добавит чат 2; до этого показываем автора заявки-арендатора.
    author: row.author.role === "TENANT" ? { name: personName(row.author), phone: row.author.phone } : null,
    attachments: row.attachments.map((file) => ({
      id: file.id,
      fileName: file.fileName,
      url: `/api/requests/${row.id}/attachments/${file.id}`,
    })),
    comments: row.comments.map((comment) => ({
      id: comment.id,
      author: personName(comment.user),
      text: comment.comment,
      at: comment.createdAt,
    })),
  }
}
