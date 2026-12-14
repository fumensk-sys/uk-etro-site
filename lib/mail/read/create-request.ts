/**
 * Атомарное создание заявки Helpdesk прямо из карточки письма («Разбор почты»).
 *
 * - Переиспользует штатную модель `Request` (сквозная нумерация `number @default(autoincrement())`),
 *   маршрутизацию подразделений (`resolveRequestDepartment`) и уведомление администраторам.
 * - Копирует только проверенные вложения (`STORED` + `CLEAN`) допустимых форматов.
 * - Создаёт `MailLink` на новую заявку и (если выбран) на контрагента, переводит письмо в `MATCHED`
 *   при привязке к контрагенту и пишет событие в `AuditLog`.
 * - Защищает от случайных дублей: если письмо уже связано с заявкой, без `confirmDuplicate: true`
 *   возвращает `409 DUPLICATE_REQUEST_CONFIRMATION_REQUIRED` со списком существующих заявок.
 */
import { readFile, rm } from "node:fs/promises"
import { RequestPriority, RequestRecurrence, RequestStatus, type PrismaClient } from "@prisma/client"
import { z } from "zod"
import { ApiError } from "@/lib/api/errors"
import { audit } from "@/lib/audit/log"
import { getCapability } from "@/lib/capabilities"
import { saveRequestAttachmentBuffer } from "@/lib/file-storage"
import { getAdminEmails, sendMailSafe } from "@/lib/mailer"
import { resolveMailAttachmentMime } from "@/lib/mail/attachment-mime"
import {
  MAIL_REQUEST_CATEGORY_IDS,
  isAttachmentCopyableToRequest,
} from "@/lib/mail/request-from-mail-helpers"
import { resolveRequestDepartment } from "@/lib/requests/department-routing"
import { formatRequestNumber } from "@/lib/requests/number"
import { canReadMail, resolveMailBlobPath } from "./service"

const idSchema = z.string().trim().min(1).max(64)

export const createRequestFromMailSchema = z
  .object({
    subject: z
      .string()
      .trim()
      .min(2, "Укажите заголовок заявки (не короче 2 символов).")
      .max(200, "Заголовок заявки не длиннее 200 символов."),
    description: z
      .string()
      .trim()
      .min(2, "Укажите описание заявки (не короче 2 символов).")
      .max(10_000, "Описание заявки не длиннее 10 000 символов."),
    counterpartyId: idSchema.nullable().optional(),
    premiseId: idSchema.nullable().optional(),
    externalAddress: z.string().trim().max(300, "Адрес не длиннее 300 символов.").nullable().optional(),
    category: z.enum(MAIL_REQUEST_CATEGORY_IDS).default("GENERAL"),
    departmentId: idSchema.nullable().optional(),
    priority: z.enum(["LOW", "MEDIUM", "HIGH"]).default("MEDIUM"),
    attachmentIds: z.array(idSchema).max(10, "К заявке можно прикрепить не более 10 вложений.").default([]),
    confirmDuplicate: z.boolean().optional().default(false),
  })
  .strict()

export type CreateRequestFromMailInput = z.infer<typeof createRequestFromMailSchema>

type Actor = {
  id: string
  role: string
  firstName?: string
  lastName?: string
  departmentId?: string | null
}

type Meta = { ip?: string | null; userAgent?: string | null }

export type CreateRequestFromMailDeps = {
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>
  readBlobBytes?: (storageKey: string) => Promise<Buffer | null>
  saveAttachment?: typeof saveRequestAttachmentBuffer
  removeSavedFile?: (filePath: string) => Promise<void>
  notifyAdmins?: (payload: {
    formattedNumber: string
    subject: string
    description: string
    authorName: string
    objectLabel: string
  }) => Promise<void>
}

const DEFAULT_SLA_MS = 48 * 60 * 60 * 1000

async function defaultReadBlobBytes(storageKey: string): Promise<Buffer | null> {
  const fullPath = resolveMailBlobPath(storageKey)
  return readFile(fullPath).catch(() => null)
}

async function defaultNotifyAdmins(payload: {
  formattedNumber: string
  subject: string
  description: string
  authorName: string
  objectLabel: string
}) {
  const emails = await getAdminEmails()
  await Promise.all(
    emails.map((to) =>
      sendMailSafe({
        to,
        subject: `Новая заявка ${payload.formattedNumber}: ${payload.subject}`,
        text:
          `Поступила новая заявка ${payload.formattedNumber} (создана из переписки, автор: ${payload.authorName}).\n` +
          `Объект: ${payload.objectLabel}.\n` +
          `Тема: ${payload.subject}\n\n${payload.description}`,
      }),
    ),
  )
}

function mapPriority(priority: CreateRequestFromMailInput["priority"]): RequestPriority {
  if (priority === "HIGH") return RequestPriority.HIGH
  if (priority === "LOW") return RequestPriority.LOW
  return RequestPriority.MEDIUM
}

export async function createRequestFromMail(
  db: PrismaClient,
  actor: Actor,
  messageId: string,
  rawInput: CreateRequestFromMailInput,
  meta: Meta = {},
  deps: CreateRequestFromMailDeps = {},
) {
  if (!canReadMail(actor.role)) {
    throw new ApiError(404, "NOT_FOUND", "Не найдено.")
  }
  if (!getCapability("helpdesk", deps.env).enabled) {
    throw new ApiError(404, "FEATURE_DISABLED", "Модуль заявок отключён.")
  }

  const input = createRequestFromMailSchema.parse(rawInput)
  const premiseId = input.premiseId?.trim() || null
  const externalAddress = input.externalAddress?.trim() || ""
  const counterpartyId = input.counterpartyId?.trim() || null
  const requestedDepartmentId = input.departmentId?.trim() || null
  const attachmentIds = [...new Set(input.attachmentIds)]

  if (!premiseId && !externalAddress) {
    throw new ApiError(400, "PREMISE_OR_ADDRESS_REQUIRED", "Выберите помещение или укажите адрес объекта.")
  }

  const message = await db.mailMessage.findFirst({
    where: { id: messageId, state: "COMPLETE" },
    select: {
      id: true,
      subject: true,
      triageStatus: true,
      links: {
        select: {
          id: true,
          counterpartyId: true,
          requestId: true,
          request: { select: { id: true, number: true, subject: true, status: true } },
        },
      },
      attachments: {
        where: attachmentIds.length > 0 ? { id: { in: attachmentIds } } : { id: { in: [] } },
        select: {
          id: true,
          fileName: true,
          detectedType: true,
          declaredType: true,
          sha256: true,
          state: true,
          scanStatus: true,
        },
      },
    },
  })
  if (!message) {
    throw new ApiError(404, "NOT_FOUND", "Письмо не найдено.")
  }

  const existingRequests = message.links
    .map((link) => link.request)
    .filter((req): req is { id: string; number: number; subject: string; status: RequestStatus } => Boolean(req))
    .map((req) => ({
      id: req.id,
      number: req.number,
      formattedNumber: formatRequestNumber(req.number, req.id),
      subject: req.subject,
      status: req.status,
    }))

  if (existingRequests.length > 0 && !input.confirmDuplicate) {
    throw new ApiError(
      409,
      "DUPLICATE_REQUEST_CONFIRMATION_REQUIRED",
      "По этому письму уже создана заявка. Подтвердите повторное создание, чтобы не создать дубль.",
      { existingRequests },
    )
  }

  let objectLabel = externalAddress
  if (premiseId) {
    const premise = await db.premise.findUnique({
      where: { id: premiseId },
      select: { id: true, number: true, building: { select: { name: true } } },
    })
    if (!premise) {
      throw new ApiError(400, "PREMISE_NOT_FOUND", "Выбранное помещение не найдено.")
    }
    objectLabel = premise.building ? `${premise.building.name}, помещение ${premise.number}` : `Помещение ${premise.number}`
  }

  if (counterpartyId) {
    const cp = await db.counterparty.findUnique({ where: { id: counterpartyId }, select: { id: true } })
    if (!cp) {
      throw new ApiError(400, "COUNTERPARTY_NOT_FOUND", "Выбранный контрагент не найден.")
    }
  }

  let departmentId: string | null = null
  if (requestedDepartmentId) {
    const dept = await db.department.findUnique({
      where: { id: requestedDepartmentId },
      select: { id: true, isActive: true },
    })
    if (!dept || !dept.isActive) {
      throw new ApiError(400, "DEPARTMENT_NOT_FOUND", "Выбранное подразделение не найдено или отключено.")
    }
    departmentId = dept.id
  } else {
    departmentId = await resolveRequestDepartment(
      {
        type: input.category,
        author: { id: actor.id, role: actor.role, departmentId: actor.departmentId ?? null },
      },
      db as unknown as Parameters<typeof resolveRequestDepartment>[1],
    )
  }

  // Проверяем вложения и копируем их на диск до транзакции (при ошибке транзакции удаляем копии).
  if (attachmentIds.length > 0 && message.attachments.length !== attachmentIds.length) {
    throw new ApiError(404, "NOT_FOUND", "Одно из выбранных вложений не найдено в этом письме.")
  }

  const readBlobBytes = deps.readBlobBytes ?? defaultReadBlobBytes
  const saveAttachment = deps.saveAttachment ?? saveRequestAttachmentBuffer
  const removeSavedFile = deps.removeSavedFile ?? ((filePath: string) => rm(filePath, { force: true }))

  const preparedAttachments: Array<{ fileName: string; fileUrl: string; filePath: string }> = []
  try {
    for (const attachmentId of attachmentIds) {
      const attachment = message.attachments.find((item) => item.id === attachmentId)
      if (!attachment) {
        throw new ApiError(404, "NOT_FOUND", "Вложение не найдено.")
      }
      if (attachment.state !== "STORED" || attachment.scanStatus !== "CLEAN") {
        throw new ApiError(
          409,
          "ATTACHMENT_NOT_AVAILABLE",
          `Вложение «${attachment.fileName}» не прошло антивирусную проверку и не может быть прикреплено к заявке.`,
        )
      }
      if (!isAttachmentCopyableToRequest(attachment)) {
        throw new ApiError(
          400,
          "ATTACHMENT_TYPE_NOT_SUPPORTED",
          `Формат файла «${attachment.fileName}» не поддерживается для прикрепления к заявке.`,
        )
      }
      const blob = await db.mailBlob.findUnique({
        where: { sha256: attachment.sha256 },
        select: { storageKey: true },
      })
      if (!blob) {
        throw new ApiError(404, "NOT_FOUND", `Файл вложения «${attachment.fileName}» не найден в хранилище.`)
      }
      const bytes = await readBlobBytes(blob.storageKey)
      if (!bytes) {
        throw new ApiError(404, "NOT_FOUND", `Файл вложения «${attachment.fileName}» не найден в хранилище.`)
      }
      const mime = resolveMailAttachmentMime({
        detectedType: attachment.detectedType,
        declaredType: attachment.declaredType,
        fileName: attachment.fileName,
      })
      const saved = await saveAttachment({ bytes, fileName: attachment.fileName, mime })
      preparedAttachments.push({
        fileName: attachment.fileName,
        fileUrl: saved.fileUrl,
        filePath: saved.filePath,
      })
    }

    const slaDeadline = new Date(Date.now() + DEFAULT_SLA_MS)

    const outcome = await db.$transaction(async (tx) => {
      const created = await tx.request.create({
        data: {
          premiseId,
          externalAddress: premiseId ? "" : externalAddress,
          authorId: actor.id,
          departmentId,
          type: input.category,
          priority: mapPriority(input.priority),
          subject: input.subject,
          description: input.description,
          status: RequestStatus.NEW,
          slaDeadline,
          isPlanned: false,
          recurrence: RequestRecurrence.NONE,
          ...(preparedAttachments.length > 0
            ? {
                attachments: {
                  create: preparedAttachments.map((item) => ({
                    fileName: item.fileName,
                    fileUrl: item.fileUrl,
                  })),
                },
              }
            : {}),
        },
        select: {
          id: true,
          number: true,
          subject: true,
          status: true,
          priority: true,
          type: true,
          departmentId: true,
          premiseId: true,
          slaDeadline: true,
          createdAt: true,
        },
      })

      if (tx.requestEvent && typeof tx.requestEvent.create === "function") {
        await tx.requestEvent.create({
          data: {
            requestId: created.id,
            actorId: actor.id,
            action: "CREATE",
            toStatus: RequestStatus.NEW,
            payload: { source: "mail", mailMessageId: messageId },
          },
        })
      }

      const requestLink = await tx.mailLink.create({
        data: {
          messageId,
          requestId: created.id,
          method: "MANUAL",
          createdById: actor.id,
        },
        select: { id: true, requestId: true, method: true, createdAt: true },
      })

      let counterpartyLinked = false
      if (counterpartyId) {
        const existingCpLink = await tx.mailLink.findFirst({
          where: { messageId, counterpartyId },
          select: { id: true },
        })
        if (!existingCpLink) {
          await tx.mailLink.create({
            data: {
              messageId,
              counterpartyId,
              method: "MANUAL",
              createdById: actor.id,
            },
          })
          counterpartyLinked = true
        }
        if (message.triageStatus !== "MATCHED") {
          await tx.mailMessage.update({
            where: { id: messageId },
            data: { triageStatus: "MATCHED" },
          })
        }
      }

      await audit(
        {
          actorId: actor.id,
          action: "mail.create_request",
          entity: "MailMessage",
          entityId: messageId,
          after: {
            requestId: created.id,
            requestNumber: created.number,
            counterpartyId,
            counterpartyLinked,
            premiseId,
            departmentId,
            category: input.category,
            priority: input.priority,
            attachmentIds,
            attachmentsCopied: preparedAttachments.length,
          },
          meta,
        },
        tx,
      )

      return { created, requestLink, counterpartyLinked }
    })

    const formattedNumber = formatRequestNumber(outcome.created.number, outcome.created.id)
    const authorName = [actor.firstName, actor.lastName].filter(Boolean).join(" ").trim() || "Сотрудник УК"
    const notify = deps.notifyAdmins ?? defaultNotifyAdmins
    void notify({
      formattedNumber,
      subject: outcome.created.subject,
      description: input.description,
      authorName,
      objectLabel,
    }).catch(() => undefined)

    return {
      request: {
        id: outcome.created.id,
        number: outcome.created.number,
        formattedNumber,
        subject: outcome.created.subject,
        status: outcome.created.status,
        priority: outcome.created.priority,
        category: outcome.created.type,
        departmentId: outcome.created.departmentId,
        premiseId: outcome.created.premiseId,
        attachmentsCopied: preparedAttachments.length,
      },
      link: outcome.requestLink,
      counterpartyLinked: outcome.counterpartyLinked,
    }
  } catch (error) {
    // Откат скопированных файлов при сбое подготовки или транзакции БД.
    for (const saved of preparedAttachments) {
      await removeSavedFile(saved.filePath).catch(() => undefined)
    }
    throw error
  }
}
