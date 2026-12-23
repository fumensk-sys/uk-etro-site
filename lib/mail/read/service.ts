/**
 * Чтение корпоративной переписки (ТЗ 3.6.4–3.6.5, 3.6.8; сценарии 8 и 12).
 *
 * Права: только уполномоченные сотрудники (MAIL_ROLES — ADMIN и договорной отдел); мастер, руководитель другого
 * профиля и арендатор писем не видят — проверка в каждом маршруте, а не в интерфейсе. Права те же для поиска,
 * предпросмотра и скачивания. Привязка к арендатору письмо в его кабинете не публикует.
 * HTML очищается при приёме и ещё раз при выдаче; вложение выдаётся только STORED + CLEAN, всегда с nosniff и
 * CSP sandbox, активное содержимое — как application/octet-stream. Ручные связи и скачивания — в AuditLog.
 */
import { readFile } from "node:fs/promises"
import path from "node:path"
import { Prisma, type MailDirection, type MailTriageStatus, type PrismaClient } from "@prisma/client"
import { ApiError } from "@/lib/api/errors"
import { audit } from "@/lib/audit/log"
import { getUploadsDirectory } from "@/lib/file-storage"
import { fileResponseHeaders } from "@/lib/files/serve"
import {
  parsePreviewQuery,
  pdfPreviewMetaResponse,
  pdfPreviewPageResponse,
  probePdfPreview,
  renderPdfPreviewPage,
  type PdfPreviewDeps,
} from "@/lib/files/pdf-preview"
import { sanitizeMailHtml } from "@/lib/mail/ingest/sanitize"
import { resolveMailAttachmentMime } from "@/lib/mail/attachment-mime"
import { STAFF_ROLES, isStaffRole } from "@/lib/role-policy"
import {
  isOwnMailAddress,
  resolveMailboxFilterAddresses,
  resolveMailMailboxPreview,
  type MailboxTagConfig,
} from "../service-mailboxes"
import { extractEmailDomain } from "../domain-autolink"
import { readDomainAutolinkRules } from "../domain-autolink-settings"
import { readMailboxTags } from "../mailbox-tags-settings"
import { externalAddresses, ownDomains } from "./matching"
import { threadKeyOf } from "./thread"

export const MAIL_ROLES = ["ADMIN", "CONTRACT_OFFICER"] as const
export const TRIAGE_QUEUE: MailTriageStatus[] = ["AMBIGUOUS", "UNMATCHED"]

type Actor = { id: string; role: string }
type Meta = { ip?: string | null; userAgent?: string | null }

export function canReadMail(role: string): boolean {
  return (MAIL_ROLES as readonly string[]).includes(role)
}

function requireMailRole(actor: Actor) {
  // 404, а не 403: раздел для остальных ролей не существует (как в proxy).
  if (!canReadMail(actor.role)) throw new ApiError(404, "NOT_FOUND", "Не найдено.")
}

const notFound = () => new ApiError(404, "NOT_FOUND", "Письмо не найдено.")

export type MailListQuery = {
  counterpartyId?: string
  requestId?: string
  staffUserId?: string
  departmentId?: string
  /** queue — очередь ручного разбора (AMBIGUOUS + UNMATCHED); internal_staff — привязанные к сотрудникам/подразделениям УК. */
  triage?: MailTriageStatus | "queue" | "internal_staff"
  direction?: MailDirection
  /** Фильтр по почтовому ящику УК (например, arenda@uketro.ru / uk_zayavka@uketro.ru / uk_zayavka@eag.su). */
  mailbox?: string
  /** Фильтр по идентификатору настроенного тега ящика (например, zayavka / arenda). */
  mailboxTag?: string
  q?: string
  from?: Date
  to?: Date
}

const linkSelect = {
  id: true,
  method: true,
  createdAt: true,
  counterparty: { select: { id: true, name: true, inn: true } },
  request: { select: { id: true, number: true, subject: true, status: true } },
  staffUser: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      role: true,
      department: { select: { id: true, name: true } },
    },
  },
  department: { select: { id: true, name: true, kind: true, email: true } },
} satisfies Prisma.MailLinkSelect

function listWhere(query: MailListQuery, mailboxTags: readonly MailboxTagConfig[]): Prisma.MailMessageWhereInput {
  const and: Prisma.MailMessageWhereInput[] = [{ state: "COMPLETE" }]
  if (query.counterpartyId) and.push({ links: { some: { counterpartyId: query.counterpartyId } } })
  if (query.requestId) and.push({ links: { some: { requestId: query.requestId } } })
  if (query.staffUserId) and.push({ links: { some: { staffUserId: query.staffUserId } } })
  if (query.departmentId) and.push({ links: { some: { departmentId: query.departmentId } } })
  if (query.triage === "queue") and.push({ triageStatus: { in: TRIAGE_QUEUE } })
  else if (query.triage === "internal_staff") {
    and.push({ links: { some: { OR: [{ staffUserId: { not: null } }, { departmentId: { not: null } }] } } })
  } else if (query.triage) and.push({ triageStatus: query.triage })
  if (query.direction) and.push({ direction: query.direction })
  const filterAddresses = resolveMailboxFilterAddresses(
    { mailbox: query.mailbox, mailboxTag: query.mailboxTag },
    mailboxTags,
  )
  if (filterAddresses !== null) {
    if (filterAddresses.length === 0) {
      // Технический ящик архива или неизвестный тег не участвуют в пользовательской фильтрации.
      and.push({ id: { in: [] } })
    } else {
      and.push({
        OR: filterAddresses.flatMap((address) => [
          { fromAddress: { equals: address, mode: "insensitive" as const } },
          {
            participants: {
              some: {
                role: { in: ["TO" as const, "CC" as const, "FROM" as const] },
                address: { equals: address, mode: "insensitive" as const },
              },
            },
          },
        ]),
      })
    }
  }
  if (query.from || query.to) and.push({ sentAt: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lt: query.to } : {}) } })
  const q = query.q?.trim()
  if (q) {
    and.push({
      OR: [
        { subject: { contains: q, mode: "insensitive" } },
        { text: { contains: q, mode: "insensitive" } },
        { fromAddress: { contains: q, mode: "insensitive" } },
        { fromName: { contains: q, mode: "insensitive" } },
        { participants: { some: { address: { contains: q, mode: "insensitive" } } } },
        { attachments: { some: { fileName: { contains: q, mode: "insensitive" } } } },
        { links: { some: { staffUser: { firstName: { contains: q, mode: "insensitive" } } } } },
        { links: { some: { staffUser: { lastName: { contains: q, mode: "insensitive" } } } } },
        { links: { some: { department: { name: { contains: q, mode: "insensitive" } } } } },
      ],
    })
  }
  return { AND: and }
}

export async function listMail(db: PrismaClient, actor: Actor, query: MailListQuery, page: { skip: number; take: number }) {
  requireMailRole(actor)
  const mailboxTags = await readMailboxTags(db)
  const where = listWhere(query, mailboxTags)
  const [rows, total] = await Promise.all([
    db.mailMessage.findMany({
      where,
      orderBy: [{ sentAt: { sort: "desc", nulls: "last" } }, { receivedAt: "desc" }],
      skip: page.skip,
      take: page.take,
      select: {
        id: true,
        messageId: true,
        inReplyTo: true,
        references: true,
        subject: true,
        fromAddress: true,
        fromName: true,
        sentAt: true,
        receivedAt: true,
        direction: true,
        triageStatus: true,
        text: true,
        _count: { select: { attachments: true } },
        links: { select: linkSelect },
        participants: {
          where: { role: { in: ["TO", "CC"] } },
          orderBy: { position: "asc" },
          select: { role: true, address: true, name: true },
        },
      },
    }),
    db.mailMessage.count({ where }),
  ])
  const domains = ownDomains()
  return {
    items: rows.map(({ text, _count, participants = [], messageId: _messageId, inReplyTo: _inReplyTo, references: _references, ...row }) => {
      const mailboxPreview = resolveMailMailboxPreview({
        direction: row.direction,
        fromAddress: row.fromAddress,
        fromName: row.fromName,
        participants,
        ownDomains: domains,
        mailboxTags,
      })
      return {
        ...row,
        // Ключ цепочки считает сервер: UI группирует письма, не разбирая тему (п. 5.4 handoff).
        threadKey: threadKeyOf({ id: row.id, subject: row.subject, inReplyTo: _inReplyTo, references: _references }),
        snippet: text.replace(/\s+/g, " ").trim().slice(0, 200),
        attachmentsCount: _count.attachments,
        serviceMailbox: mailboxPreview.serviceMailbox,
        recipientPreview: mailboxPreview.recipientPreview,
      }
    }),
    total,
  }
}

const detailLinkSelect = {
  id: true,
  method: true,
  createdAt: true,
  counterparty: {
    select: {
      id: true,
      name: true,
      inn: true,
      emails: true,
      phones: true,
      portalUserId: true,
      contacts: { where: { isArchived: false }, select: { fullName: true, emails: true, phones: true } },
      portalUser: { select: { id: true, email: true, isActive: true, role: true } },
    },
  },
  request: { select: { id: true, number: true, subject: true, status: true } },
  staffUser: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      role: true,
      department: { select: { id: true, name: true } },
    },
  },
  department: { select: { id: true, name: true, kind: true, email: true } },
} satisfies Prisma.MailLinkSelect

export async function getMail(db: PrismaClient, actor: Actor, id: string) {
  requireMailRole(actor)
  const message = await db.mailMessage.findFirst({
    where: { id, state: "COMPLETE" },
    select: {
      id: true,
      messageId: true,
      inReplyTo: true,
      references: true,
      subject: true,
      fromAddress: true,
      fromName: true,
      sentAt: true,
      receivedAt: true,
      direction: true,
      text: true,
      htmlSanitized: true,
      externalImagesBlocked: true,
      triageStatus: true,
      // Скрытые копии (BCC) не принимаются коннектором и здесь не появляются (ТЗ 3.6.5).
      participants: { select: { role: true, address: true, name: true }, orderBy: { position: "asc" } },
      attachments: {
        select: { id: true, fileName: true, size: true, detectedType: true, declaredType: true, inline: true, state: true, scanStatus: true, reason: true },
        orderBy: { partKey: "asc" },
      },
      links: { select: detailLinkSelect, orderBy: { createdAt: "asc" } },
    },
  })
  if (!message) throw notFound()
  // Повторная очистка при выдаче: HTML из БД не считается доверенным (вторая линия защиты).
  const html = message.htmlSanitized ? sanitizeMailHtml(message.htmlSanitized) : null
  const threadKeys = [...new Set([message.inReplyTo, ...message.references].filter((value): value is string => Boolean(value)))]
  const thread = await db.mailMessage.findMany({
    where: {
      state: "COMPLETE",
      id: { not: message.id },
      OR: [
        ...(threadKeys.length > 0 ? [{ messageId: { in: threadKeys } }] : []),
        ...(message.messageId ? [{ inReplyTo: message.messageId }, { references: { has: message.messageId } }] : []),
      ],
    },
    orderBy: { sentAt: "asc" },
    take: 100,
    select: { id: true, subject: true, fromAddress: true, sentAt: true, direction: true },
  })

  // Кандидаты-контрагенты для быстрой привязки по клавишам 1 / 2 / 3 в очереди разбора.
  const domains = ownDomains()
  const [mailboxTags, domainRules] = await Promise.all([readMailboxTags(db), readDomainAutolinkRules(db, domains)])
  const fromDomain = extractEmailDomain(message.fromAddress)
  const linkedIds = new Set(message.links.map((link) => link.counterparty?.id).filter((value): value is string => Boolean(value)))
  const external = externalAddresses([message.fromAddress, ...message.participants.map((item) => item.address)], domains, mailboxTags)
  const externalDomains = [...new Set(external.map((address) => address.slice(address.lastIndexOf("@") + 1)).filter(Boolean))]
  let suggestedCounterparties: Array<{ id: string; name: string; inn: string | null }> = []
  if (message.triageStatus !== "MATCHED" && db.counterparty && typeof db.counterparty.findMany === "function") {
    const candidates = await db.counterparty.findMany({
      where: {
        isArchived: false,
        ...(linkedIds.size > 0 ? { id: { notIn: [...linkedIds] } } : {}),
        ...(external.length > 0 || externalDomains.length > 0
          ? {
              OR: [
                ...(external.length > 0 ? [{ emails: { hasSome: external } }] : []),
                ...(external.length > 0 ? [{ portalUser: { email: { in: external, mode: "insensitive" as const } } }] : []),
                ...externalDomains.map((domain) => ({ name: { contains: domain.split(".")[0] ?? domain, mode: "insensitive" as const } })),
              ],
            }
          : {}),
      },
      orderBy: { name: "asc" },
      take: 3,
      select: { id: true, name: true, inn: true },
    })
    if (candidates.length > 0) {
      suggestedCounterparties = candidates
    } else {
      suggestedCounterparties = await db.counterparty.findMany({
        where: { isArchived: false, ...(linkedIds.size > 0 ? { id: { notIn: [...linkedIds] } } : {}) },
        orderBy: { updatedAt: "desc" },
        take: 3,
        select: { id: true, name: true, inn: true },
      })
    }
  }

  // Кандидаты-сотрудники и подразделения УК для быстрой привязки внутренних писем (@uketro.ru).
  const allAddresses = [
    ...new Set(
      [message.fromAddress, ...message.participants.map((item) => item.address)]
        .map((address) => address.trim().toLowerCase())
        .filter((address) => address.includes("@")),
    ),
  ]
  const ownParticipantEmails = allAddresses.filter((address) => isOwnMailAddress(address, domains, mailboxTags))
  const linkedStaffIds = new Set(message.links.map((link) => link.staffUser?.id).filter((value): value is string => Boolean(value)))
  const linkedDepartmentIds = new Set(message.links.map((link) => link.department?.id).filter((value): value is string => Boolean(value)))
  let suggestedStaff: Array<{
    id: string
    firstName: string
    lastName: string
    email: string
    role: string
    department: { id: string; name: string } | null
  }> = []
  let suggestedDepartments: Array<{ id: string; name: string; kind: string; email: string | null }> = []
  if (message.triageStatus !== "MATCHED" && ownParticipantEmails.length > 0) {
    if (db.user && typeof db.user.findMany === "function") {
      suggestedStaff = await db.user.findMany({
        where: {
          isActive: true,
          role: { in: [...STAFF_ROLES] },
          ...(linkedStaffIds.size > 0 ? { id: { notIn: [...linkedStaffIds] } } : {}),
          email: { in: ownParticipantEmails, mode: "insensitive" },
        },
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
        take: 3,
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          role: true,
          department: { select: { id: true, name: true } },
        },
      })
    }
    if (db.department && typeof db.department.findMany === "function") {
      const deptIdsFromStaff = suggestedStaff
        .map((staff) => staff.department?.id)
        .filter((value): value is string => typeof value === "string" && !linkedDepartmentIds.has(value))
      suggestedDepartments = await db.department.findMany({
        where: {
          isActive: true,
          ...(linkedDepartmentIds.size > 0 ? { id: { notIn: [...linkedDepartmentIds] } } : {}),
          OR: [
            { email: { in: ownParticipantEmails, mode: "insensitive" } },
            ...(deptIdsFromStaff.length > 0 ? [{ id: { in: deptIdsFromStaff } }] : []),
          ],
        },
        orderBy: { name: "asc" },
        take: 3,
        select: { id: true, name: true, kind: true, email: true },
      })
    }
  }

  const { htmlSanitized: _html, inReplyTo: _reply, references: _refs, ...rest } = message
  return {
    ...rest,
    canManageTenantAccounts: actor.role === "ADMIN",
    links: message.links.map((link) => {
      const hasActivePortalAccount = Boolean(
        link.counterparty?.portalUserId &&
          link.counterparty.portalUser?.isActive &&
          link.counterparty.portalUser?.role === "TENANT",
      )
      const autolinkDomain =
        link.method === "AUTO" &&
        link.counterparty &&
        message.direction === "INBOUND" &&
        fromDomain &&
        domainRules.some((rule) => rule.domain === fromDomain && rule.counterpartyId === link.counterparty?.id)
          ? fromDomain
          : null
      return {
        id: link.id,
        method: link.method,
        autolinkDomain,
        createdAt: link.createdAt,
        request: link.request,
        staffUser: link.staffUser ?? null,
        department: link.department ?? null,
        counterparty: link.counterparty
          ? {
              id: link.counterparty.id,
              name: link.counterparty.name,
              inn: link.counterparty.inn,
              emails: [
                ...new Set(
                  [
                    ...(link.counterparty.emails ?? []),
                    ...(link.counterparty.contacts?.flatMap((contact) => contact.emails ?? []) ?? []),
                    ...(link.counterparty.portalUser?.email ? [link.counterparty.portalUser.email] : []),
                  ]
                    .map((email) => email.trim().toLowerCase())
                    .filter(Boolean),
                ),
              ],
              phones: [
                ...new Set(
                  [
                    ...(link.counterparty.phones ?? []),
                    ...(link.counterparty.contacts?.flatMap((contact) => contact.phones ?? []) ?? []),
                  ]
                    .map((phone) => phone.trim())
                    .filter(Boolean),
                ),
              ],
              hasActivePortalAccount,
              portalAccountEmail: hasActivePortalAccount ? (link.counterparty.portalUser?.email ?? null) : null,
            }
          : null,
      }
    }),
    ownDomains: domains,
    mailboxTags,
    suggestedCounterparties,
    suggestedStaff,
    suggestedDepartments,
    html: html?.html ?? null,
    externalImagesBlocked: message.externalImagesBlocked || Boolean(html?.externalImagesBlocked),
    attachments: message.attachments.map((item) => ({
      ...item,
      mimeType: resolveMailAttachmentMime({
        detectedType: item.detectedType,
        declaredType: item.declaredType,
        fileName: item.fileName,
      }),
      downloadable: item.state === "STORED" && item.scanStatus === "CLEAN",
      downloadUrl: item.state === "STORED" && item.scanStatus === "CLEAN" ? `/api/mail/messages/${message.id}/attachments/${item.id}` : null,
    })),
    thread: thread.filter((item) => item.id !== message.id),
  }
}

/** Настроенные теги служебных ящиков и алиасы (чтение для ADMIN и CONTRACT_OFFICER). */
export async function listMailboxTags(db: PrismaClient, actor: Actor) {
  requireMailRole(actor)
  return { tags: await readMailboxTags(db) }
}

/** Справочник сотрудников и подразделений УК для диалога привязки письма (только MAIL_ROLES, без ПДн арендаторов). */
export async function listMailLinkTargets(
  db: PrismaClient,
  actor: Actor,
  query: { kind: "staff" | "department"; q?: string },
) {
  requireMailRole(actor)
  const q = query.q?.trim()
  if (query.kind === "staff") {
    const items = await db.user.findMany({
      where: {
        isActive: true,
        role: { in: [...STAFF_ROLES] },
        ...(q
          ? {
              OR: [
                { firstName: { contains: q, mode: "insensitive" } },
                { lastName: { contains: q, mode: "insensitive" } },
                { email: { contains: q, mode: "insensitive" } },
                { department: { name: { contains: q, mode: "insensitive" } } },
              ],
            }
          : {}),
      },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      take: 20,
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        role: true,
        department: { select: { id: true, name: true } },
      },
    })
    return { items }
  }

  const items = await db.department.findMany({
    where: {
      isActive: true,
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: "insensitive" } },
              { email: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: { name: "asc" },
    take: 20,
    select: { id: true, name: true, kind: true, email: true },
  })
  return { items }
}

export function resolveMailBlobPath(storageKey: string): string {
  if (!storageKey || storageKey.includes("\0") || storageKey.includes("\\") || !storageKey.startsWith("mail/")) {
    throw notFound()
  }
  const subPath = storageKey.slice("mail/".length)
  const segments = subPath.split("/")
  if (segments.length === 0 || segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw notFound()
  }
  const mailRoot = path.resolve(getUploadsDirectory(), "mail")
  const resolved = path.resolve(mailRoot, ...segments)
  const relative = path.relative(mailRoot, resolved)
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw notFound()
  }
  return resolved
}

function blobPath(storageKey: string): string {
  return resolveMailBlobPath(storageKey)
}

export async function downloadMailAttachment(
  db: PrismaClient,
  actor: Actor,
  messageId: string,
  attachmentId: string,
  options: { inline?: boolean; meta?: Meta } = {},
): Promise<Response> {
  requireMailRole(actor)
  const attachment = await db.mailAttachment.findFirst({
    where: { id: attachmentId, messageId, message: { state: "COMPLETE" } },
    select: { id: true, fileName: true, detectedType: true, declaredType: true, sha256: true, state: true, scanStatus: true },
  })
  if (!attachment) throw new ApiError(404, "NOT_FOUND", "Вложение не найдено.")
  // Карантин, отказ и непроверенное не публикуются как проверенные (ТЗ 3.6.8).
  if (attachment.state !== "STORED" || attachment.scanStatus !== "CLEAN") {
    throw new ApiError(409, "ATTACHMENT_NOT_AVAILABLE", "Вложение не прошло проверку или ещё не загружено.", { state: attachment.state, scanStatus: attachment.scanStatus })
  }
  const response = await mailAttachmentResponse(db, attachment, options.inline ? "inline" : "attachment")
  await audit({
    actorId: actor.id,
    action: "mail.attachment.download",
    entity: "MailAttachment",
    entityId: attachment.id,
    after: { messageId, sha256: attachment.sha256 },
    meta: options.meta,
  }, db)
  return response
}

/** Постраничный предпросмотр PDF-вложения переписки (только STORED + CLEAN и роли MAIL_ROLES). */
export async function previewMailAttachment(
  db: PrismaClient,
  actor: Actor,
  messageId: string,
  attachmentId: string,
  requestUrl: URL,
  previewDeps: PdfPreviewDeps = {},
): Promise<Response> {
  requireMailRole(actor)
  const attachment = await db.mailAttachment.findFirst({
    where: { id: attachmentId, messageId, message: { state: "COMPLETE" } },
    select: { id: true, fileName: true, detectedType: true, declaredType: true, sha256: true, state: true, scanStatus: true },
  })
  if (!attachment) throw new ApiError(404, "NOT_FOUND", "Вложение не найдено.")
  if (attachment.state !== "STORED" || attachment.scanStatus !== "CLEAN") {
    throw new ApiError(409, "ATTACHMENT_NOT_AVAILABLE", "Вложение не прошло проверку или ещё не загружено.", {
      state: attachment.state,
      scanStatus: attachment.scanStatus,
    })
  }
  const mime = resolveMailAttachmentMime({
    detectedType: attachment.detectedType,
    declaredType: attachment.declaredType,
    fileName: attachment.fileName,
  })
  if (mime !== "application/pdf" && !/\.pdf$/i.test(attachment.fileName)) {
    throw new ApiError(404, "NOT_FOUND", "Предпросмотр страниц доступен только для PDF.")
  }

  const query = parsePreviewQuery(requestUrl)
  if (query.mode === "invalid") {
    return Response.json({ error: query.error, code: "BAD_REQUEST" }, { status: 400, headers: { "Cache-Control": "no-store" } })
  }

  const blob = await db.mailBlob.findUnique({ where: { sha256: attachment.sha256 }, select: { storageKey: true } })
  if (!blob) throw new ApiError(404, "NOT_FOUND", "Вложение не найдено.")
  const pdfPath = blobPath(blob.storageKey)

  if (query.mode === "meta") {
    return pdfPreviewMetaResponse(await probePdfPreview(pdfPath, previewDeps))
  }
  return pdfPreviewPageResponse(
    await renderPdfPreviewPage({ pdfPath, sha256: attachment.sha256, page: query.page }, previewDeps),
  )
}

/** Тело проверенного вложения с безопасными заголовками; вызывающий обязан сам проверить права и STORED + CLEAN. */
export async function mailAttachmentResponse(
  db: PrismaClient,
  attachment: { fileName: string; detectedType: string | null; declaredType?: string | null; sha256: string },
  disposition: "inline" | "attachment",
): Promise<Response> {
  const blob = await db.mailBlob.findUnique({ where: { sha256: attachment.sha256 }, select: { storageKey: true, size: true } })
  if (!blob) throw new ApiError(404, "NOT_FOUND", "Вложение не найдено.")
  const bytes = await readFile(blobPath(blob.storageKey)).catch(() => null)
  if (!bytes) throw new ApiError(404, "NOT_FOUND", "Вложение не найдено.")
  const mime = resolveMailAttachmentMime({
    detectedType: attachment.detectedType,
    declaredType: attachment.declaredType,
    fileName: attachment.fileName,
  })
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: fileResponseHeaders({ mime, size: bytes.byteLength, originalName: attachment.fileName }, disposition),
  })
}

export type MailLinkInput = {
  counterpartyId?: string
  requestId?: string
  staffUserId?: string
  departmentId?: string
}

export async function linkMail(
  db: PrismaClient,
  actor: Actor,
  messageId: string,
  input: MailLinkInput,
  meta: Meta = {},
) {
  requireMailRole(actor)
  const hasCounterparty = Boolean(input.counterpartyId)
  const hasRequest = Boolean(input.requestId)
  const hasStaff = Boolean(input.staffUserId)
  const hasDepartment = Boolean(input.departmentId)
  const hasInternal = hasStaff || hasDepartment
  const groupCount = Number(hasCounterparty) + Number(hasRequest) + Number(hasInternal)
  if (groupCount !== 1) {
    throw new ApiError(400, "VALIDATION_ERROR", "Укажите контрагента, заявку или сотрудника/подразделение УК.")
  }

  return db.$transaction(async (tx) => {
    const message = await tx.mailMessage.findFirst({ where: { id: messageId, state: "COMPLETE" }, select: { id: true, triageStatus: true } })
    if (!message) throw notFound()
    if (input.counterpartyId && !(await tx.counterparty.findUnique({ where: { id: input.counterpartyId }, select: { id: true } }))) {
      throw new ApiError(400, "COUNTERPARTY_NOT_FOUND", "Контрагент не найден.")
    }
    if (input.requestId && !(await tx.request.findUnique({ where: { id: input.requestId }, select: { id: true } }))) {
      throw new ApiError(400, "REQUEST_NOT_FOUND", "Заявка не найдена.")
    }
    if (input.staffUserId) {
      const staff = await tx.user.findUnique({
        where: { id: input.staffUserId },
        select: { id: true, role: true, isActive: true },
      })
      if (!staff || !staff.isActive) {
        throw new ApiError(400, "STAFF_NOT_FOUND", "Сотрудник УК не найден или отключён.")
      }
      if (!isStaffRole(staff.role)) {
        throw new ApiError(400, "INVALID_STAFF_ROLE", "К письму можно привязать только сотрудника УК.")
      }
    }
    if (input.departmentId) {
      const department = await tx.department.findUnique({
        where: { id: input.departmentId },
        select: { id: true, isActive: true },
      })
      if (!department || !department.isActive) {
        throw new ApiError(400, "DEPARTMENT_NOT_FOUND", "Подразделение не найдено или отключено.")
      }
    }

    const targets: Array<{
      where: Prisma.MailLinkWhereInput
      data: { counterpartyId?: string | null; requestId?: string | null; staffUserId?: string | null; departmentId?: string | null }
    }> = []
    if (input.counterpartyId) {
      targets.push({ where: { messageId, counterpartyId: input.counterpartyId }, data: { counterpartyId: input.counterpartyId } })
    } else if (input.requestId) {
      targets.push({ where: { messageId, requestId: input.requestId }, data: { requestId: input.requestId } })
    } else {
      if (input.staffUserId) {
        targets.push({ where: { messageId, staffUserId: input.staffUserId }, data: { staffUserId: input.staffUserId } })
      }
      if (input.departmentId) {
        targets.push({ where: { messageId, departmentId: input.departmentId }, data: { departmentId: input.departmentId } })
      }
    }

    const toCreate = []
    for (const target of targets) {
      const existing = await tx.mailLink.findFirst({ where: target.where, select: { id: true } })
      if (!existing) toCreate.push(target.data)
    }
    if (toCreate.length === 0) throw new ApiError(409, "ALREADY_LINKED", "Связь уже есть.")

    const created = []
    for (const data of toCreate) {
      const link = await tx.mailLink.create({
        data: {
          messageId,
          counterpartyId: data.counterpartyId ?? null,
          requestId: data.requestId ?? null,
          staffUserId: data.staffUserId ?? null,
          departmentId: data.departmentId ?? null,
          method: "MANUAL",
          createdById: actor.id,
        },
        select: linkSelect,
      })
      created.push(link)
    }

    if ((hasCounterparty || hasInternal) && message.triageStatus !== "MATCHED") {
      await tx.mailMessage.update({ where: { id: messageId }, data: { triageStatus: "MATCHED" } })
    }
    await audit(
      {
        actorId: actor.id,
        action: "mail.link",
        entity: "MailMessage",
        entityId: messageId,
        before: { triageStatus: message.triageStatus },
        after: {
          linkId: created[0]!.id,
          linkIds: created.map((item) => item.id),
          counterpartyId: input.counterpartyId ?? null,
          requestId: input.requestId ?? null,
          staffUserId: input.staffUserId ?? null,
          departmentId: input.departmentId ?? null,
        },
        meta,
      },
      tx,
    )
    return created[0]!
  })
}

export async function unlinkMail(db: PrismaClient, actor: Actor, messageId: string, linkId: string, reason: string, meta: Meta = {}) {
  requireMailRole(actor)
  return db.$transaction(async (tx) => {
    const link = await tx.mailLink.findFirst({
      where: { id: linkId, messageId },
      select: { id: true, counterpartyId: true, requestId: true, staffUserId: true, departmentId: true, method: true },
    })
    if (!link) throw new ApiError(404, "NOT_FOUND", "Связь не найдена.")
    await tx.mailLink.delete({ where: { id: link.id } })
    const left = await tx.mailLink.count({
      where: {
        messageId,
        OR: [
          { counterpartyId: { not: null } },
          { staffUserId: { not: null } },
          { departmentId: { not: null } },
        ],
      },
    })
    const resolvesTriage = Boolean(link.counterpartyId || link.staffUserId || link.departmentId)
    const triageStatus: MailTriageStatus | null = resolvesTriage && left === 0 ? "UNMATCHED" : null
    if (triageStatus) await tx.mailMessage.update({ where: { id: messageId }, data: { triageStatus } })
    await audit({ actorId: actor.id, action: "mail.unlink", entity: "MailMessage", entityId: messageId, before: link, after: triageStatus ? { triageStatus } : null, reason, meta }, tx)
    return { ok: true, triageStatus }
  })
}

/** Убрать из очереди разбора (DISMISSED — не относится к контрагентам) или вернуть в очередь (UNMATCHED, AMBIGUOUS). */
export async function setMailTriage(
  db: PrismaClient,
  actor: Actor,
  messageId: string,
  status: "DISMISSED" | "UNMATCHED" | "AMBIGUOUS",
  reason: string,
  meta: Meta = {},
) {
  requireMailRole(actor)
  return db.$transaction(async (tx) => {
    const message = await tx.mailMessage.findFirst({ where: { id: messageId, state: "COMPLETE" }, select: { triageStatus: true } })
    if (!message) throw notFound()
    await tx.mailMessage.update({ where: { id: messageId }, data: { triageStatus: status } })
    await audit({ actorId: actor.id, action: "mail.triage", entity: "MailMessage", entityId: messageId, before: message, after: { triageStatus: status }, reason, meta }, tx)
    return { id: messageId, triageStatus: status }
  })
}
