/**
 * Публикация писем арендатору (сценарий 9 ТЗ, п. 5.1 handoff).
 *
 * По умолчанию письмо арендатору не видно. ADMIN и договорной отдел явно выбирают контрагента, текст (целиком или
 * выдержкой) и проверенные вложения этого же письма; запись MailTenantPublication — единственное, что видит
 * арендатор. Заголовки, BCC, получатели, HTML, остальные письма цепочки и внутренний comment наружу не отдаются.
 * Публикация и отзыв пишутся в AuditLog. Чужие вложения и непроверенные файлы публиковать нельзя.
 */
import type { PrismaClient } from "@prisma/client"
import { ApiError } from "@/lib/api/errors"
import { audit } from "@/lib/audit/log"
import { evaluatePublishGuard } from "@/lib/mail/publish-guard"
import { resolveMailAttachmentMime } from "@/lib/mail/attachment-mime"
import { readMailboxTags } from "@/lib/mail/mailbox-tags-settings"
import { ownDomains } from "./matching"
import { MAIL_ROLES, mailAttachmentResponse } from "./service"

type Actor = { id: string; role: string }
type Meta = { ip?: string | null; userAgent?: string | null }

export type PublishInput = {
  counterpartyId: string
  requestId?: string
  includeBody: boolean
  customExcerpt?: string
  attachmentIds: string[]
  comment?: string
  /** Явное подтверждение публикации при наличии посторонних доменов в переписке. */
  allowForeignDomain?: boolean
}

const messageNotFound = () => new ApiError(404, "NOT_FOUND", "Письмо не найдено.")
const publicationNotFound = () => new ApiError(404, "NOT_FOUND", "Публикация не найдена.")

function requireStaff(actor: Actor) {
  if (!(MAIL_ROLES as readonly string[]).includes(actor.role)) throw new ApiError(404, "NOT_FOUND", "Не найдено.")
}

const publicationSelect = {
  id: true,
  counterpartyId: true,
  requestId: true,
  includeBody: true,
  excerpt: true,
  comment: true,
  attachmentIds: true,
  publishedAt: true,
  revokedAt: true,
  counterparty: { select: { name: true } },
} as const

function staffDto(row: {
  id: string
  counterpartyId: string
  requestId: string | null
  includeBody: boolean
  excerpt: string | null
  comment: string | null
  attachmentIds: string[]
  publishedAt: Date
  revokedAt: Date | null
  counterparty: { name: string }
}) {
  return {
    id: row.id,
    counterpartyId: row.counterpartyId,
    counterpartyName: row.counterparty.name,
    requestId: row.requestId,
    includeBody: row.includeBody,
    hasExcerpt: row.excerpt !== null,
    comment: row.comment,
    attachmentIds: row.attachmentIds,
    publishedAt: row.publishedAt.toISOString(),
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
  }
}

export async function listPublications(db: PrismaClient, actor: Actor, messageId: string) {
  requireStaff(actor)
  if (!(await db.mailMessage.findFirst({ where: { id: messageId, state: "COMPLETE" }, select: { id: true } }))) throw messageNotFound()
  const rows = await db.mailTenantPublication.findMany({
    where: { messageId },
    orderBy: { publishedAt: "desc" },
    select: publicationSelect,
  })
  return { items: rows.map(staffDto) }
}

export async function publishMail(db: PrismaClient, actor: Actor, messageId: string, input: PublishInput, meta: Meta = {}) {
  requireStaff(actor)
  const attachmentIds = [...new Set(input.attachmentIds)]
  const excerpt = input.customExcerpt?.trim() || null
  if (input.includeBody && excerpt) {
    throw new ApiError(400, "CONFLICTING_PUBLISH_MODE", "Выберите либо текст письма целиком, либо только выдержку.")
  }
  if (!input.includeBody && !excerpt && attachmentIds.length === 0) {
    throw new ApiError(400, "NOTHING_TO_PUBLISH", "Выберите, что опубликовать: текст, выдержку или вложения.")
  }
  return db.$transaction(async (tx) => {
    const message = await tx.mailMessage.findFirst({
      where: { id: messageId, state: "COMPLETE" },
      select: {
        id: true,
        fromAddress: true,
        subject: true,
        text: true,
        participants: { select: { role: true, address: true, name: true } },
      },
    })
    if (!message) throw messageNotFound()

    // Публиковать можно только тому, с кем письмо уже связано: так нельзя отправить письмо произвольному арендатору.
    const links = await tx.mailLink.findMany({ where: { messageId }, select: { counterpartyId: true, requestId: true } })
    if (!links.some((link) => link.counterpartyId === input.counterpartyId)) {
      throw new ApiError(400, "COUNTERPARTY_NOT_LINKED", "Письмо не связано с этим контрагентом. Сначала свяжите его.")
    }
    if (input.requestId && !links.some((link) => link.requestId === input.requestId)) {
      throw new ApiError(400, "REQUEST_NOT_LINKED", "Письмо не связано с этой заявкой.")
    }
    const counterparty = await tx.counterparty.findUnique({
      where: { id: input.counterpartyId },
      select: {
        id: true,
        portalUserId: true,
        emails: true,
        contacts: { where: { isArchived: false }, select: { emails: true } },
        portalUser: { select: { email: true, isActive: true, role: true } },
      },
    })
    if (!counterparty) throw new ApiError(400, "COUNTERPARTY_NOT_FOUND", "Контрагент не найден.")
    const portalUser = counterparty.portalUser as { email?: string; isActive?: boolean; role?: string } | null | undefined
    const portalInactive =
      portalUser != null &&
      ((typeof portalUser.isActive === "boolean" && !portalUser.isActive) ||
        (typeof portalUser.role === "string" && portalUser.role !== "TENANT"))
    if (!counterparty.portalUserId || portalInactive) {
      throw new ApiError(409, "TENANT_NOT_REGISTERED", "У контрагента нет активной учётной записи в кабинете арендатора.")
    }

    const foundAttachments =
      attachmentIds.length > 0
        ? await tx.mailAttachment.findMany({
            where: { id: { in: attachmentIds }, messageId },
            select: { id: true, fileName: true, state: true, scanStatus: true, reason: true },
          })
        : []
    if (foundAttachments.length !== attachmentIds.length) {
      throw new ApiError(404, "NOT_FOUND", "Вложение не найдено.")
    }

    const counterpartyEmails = [
      ...(Array.isArray(counterparty.emails) ? counterparty.emails : []),
      ...(Array.isArray(counterparty.contacts) ? counterparty.contacts.flatMap((contact) => contact.emails ?? []) : []),
      ...(counterparty.portalUser?.email ? [counterparty.portalUser.email] : []),
    ]

    const serviceMailboxTags = await readMailboxTags(tx)
    const guard = evaluatePublishGuard({
      participants: Array.isArray(message.participants) ? message.participants : [],
      fromAddress: typeof message.fromAddress === "string" ? message.fromAddress : null,
      subject: typeof message.subject === "string" ? message.subject : null,
      bodyText: typeof message.text === "string" ? message.text : null,
      includeBody: input.includeBody,
      customExcerpt: excerpt,
      attachments: foundAttachments.map((item) => ({
        id: item.id,
        fileName: item.fileName ?? item.id,
        state: item.state,
        scanStatus: item.scanStatus,
        reason: item.reason ?? null,
      })),
      selectedAttachmentIds: attachmentIds,
      ownDomains: ownDomains(),
      counterpartyEmails,
      allowForeignDomain: input.allowForeignDomain,
      serviceMailboxTags,
    })

    if (guard.blockedAttachments.length > 0) {
      throw new ApiError(409, "ATTACHMENT_NOT_AVAILABLE", "Вложение не прошло проверку или ещё не загружено.", {
        attachmentIds: guard.blockedAttachments.map((item) => item.id),
      })
    }
    if (guard.requiresForeignDomainConfirmation && !input.allowForeignDomain) {
      throw new ApiError(
        409,
        "FOREIGN_DOMAIN_CONFIRMATION_REQUIRED",
        "В переписке обнаружены посторонние адреса. Подтвердите публикацию явно.",
        { foreignDomains: guard.foreignDomains, foreignAddresses: guard.foreignAddresses },
      )
    }

    const publication = await tx.mailTenantPublication.create({
      data: {
        messageId,
        counterpartyId: input.counterpartyId,
        requestId: input.requestId ?? null,
        includeBody: input.includeBody,
        excerpt,
        comment: input.comment?.trim() || null,
        attachmentIds,
        publishedById: actor.id,
      },
      select: publicationSelect,
    })
    await audit(
      {
        actorId: actor.id,
        action: "mail.publish",
        entity: "MailMessage",
        entityId: messageId,
        after: {
          publicationId: publication.id,
          counterpartyId: input.counterpartyId,
          requestId: input.requestId ?? null,
          includeBody: input.includeBody,
          hasExcerpt: excerpt !== null,
          attachmentIds,
          allowForeignDomain: Boolean(input.allowForeignDomain),
          guardWarnings: guard.warnings.map((warning) => warning.code),
        },
        reason: input.comment?.trim() || null,
        meta,
      },
      tx,
    )
    return staffDto(publication)
  })
}

export async function revokePublication(db: PrismaClient, actor: Actor, messageId: string, publicationId: string, meta: Meta = {}) {
  requireStaff(actor)
  return db.$transaction(async (tx) => {
    const row = await tx.mailTenantPublication.findFirst({ where: { id: publicationId, messageId }, select: { id: true, counterpartyId: true, revokedAt: true } })
    if (!row) throw publicationNotFound()
    if (row.revokedAt) throw new ApiError(409, "ALREADY_REVOKED", "Публикация уже отозвана.")
    // Условный update: два одновременных отзыва не запишут два аудита.
    const result = await tx.mailTenantPublication.updateMany({
      where: { id: row.id, revokedAt: null },
      data: { revokedAt: new Date(), revokedById: actor.id },
    })
    if (result.count === 0) throw new ApiError(409, "ALREADY_REVOKED", "Публикация уже отозвана.")
    await audit(
      {
        actorId: actor.id,
        action: "mail.unpublish",
        entity: "MailMessage",
        entityId: messageId,
        before: { publicationId: row.id, counterpartyId: row.counterpartyId },
        meta,
      },
      tx,
    )
    return { ok: true }
  })
}

/* ───────────── Арендатор ───────────── */

export type TenantPublishedMail = {
  id: string
  subject: string
  publishedAt: string
  /** Выдержка или полный текст — по выбору сотрудника; null, если текст не публиковался. */
  text: string | null
  attachments: Array<{ id: string; fileName: string; size: number; mimeType: string; downloadUrl: string }>
}

const tenantAttachmentOk = { state: "STORED", scanStatus: "CLEAN" } as const

/** Активные публикации арендатору: только его контрагенты (portalUserId), только отмеченное, только проверенные вложения. */
export async function listTenantPublishedMail(db: PrismaClient, actor: Actor): Promise<{ items: TenantPublishedMail[] }> {
  if (actor.role !== "TENANT") throw new ApiError(404, "NOT_FOUND", "Не найдено.")
  const rows = await db.mailTenantPublication.findMany({
    where: { revokedAt: null, counterparty: { portalUserId: actor.id }, message: { state: "COMPLETE" } },
    orderBy: { publishedAt: "desc" },
    take: 100,
    select: {
      id: true,
      includeBody: true,
      excerpt: true,
      attachmentIds: true,
      publishedAt: true,
      message: {
        select: {
          subject: true,
          text: true,
          // Один пакетный запрос: вложения письма, а не по запросу на публикацию.
          attachments: {
            where: tenantAttachmentOk,
            select: { id: true, fileName: true, size: true, detectedType: true, declaredType: true },
          },
        },
      },
    },
  })
  return {
    items: rows.map((row) => {
      const allowed = new Set(row.attachmentIds)
      return {
        id: row.id,
        subject: row.message.subject,
        publishedAt: row.publishedAt.toISOString(),
        text: row.excerpt ?? (row.includeBody ? row.message.text : null),
        attachments: row.message.attachments
          .filter((item) => allowed.has(item.id))
          .map((item) => ({
            id: item.id,
            fileName: item.fileName,
            size: item.size,
            mimeType: resolveMailAttachmentMime({
              detectedType: item.detectedType,
              declaredType: item.declaredType,
              fileName: item.fileName,
            }),
            downloadUrl: `/api/tenant/published-mail/${row.id}/attachments/${item.id}`,
          })),
      }
    }),
  }
}

/** Скачивание вложения арендатором: публикация его, не отозвана, вложение опубликовано, STORED + CLEAN. Иначе 404. */
export async function downloadTenantPublishedAttachment(
  db: PrismaClient,
  actor: Actor,
  publicationId: string,
  attachmentId: string,
  meta: Meta = {},
  options: { inline?: boolean } = {},
): Promise<Response> {
  const notFound = () => new ApiError(404, "NOT_FOUND", "Вложение не найдено.")
  if (actor.role !== "TENANT") throw notFound()
  const publication = await db.mailTenantPublication.findFirst({
    where: {
      id: publicationId,
      revokedAt: null,
      attachmentIds: { has: attachmentId },
      counterparty: { portalUserId: actor.id },
      message: { state: "COMPLETE" },
    },
    select: { id: true, messageId: true },
  })
  if (!publication) throw notFound()
  const attachment = await db.mailAttachment.findFirst({
    where: { id: attachmentId, messageId: publication.messageId, ...tenantAttachmentOk },
    select: { id: true, fileName: true, detectedType: true, declaredType: true, sha256: true },
  })
  if (!attachment) throw notFound()
  const response = await mailAttachmentResponse(db, attachment, options.inline ? "inline" : "attachment")
  await audit(
    {
      actorId: actor.id,
      action: "mail.publication.download",
      entity: "MailAttachment",
      entityId: attachment.id,
      after: { publicationId: publication.id },
      meta,
    },
    db,
  )
  return response
}
