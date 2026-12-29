/**
 * HTTP-обработчики модуля ЭДО СБИС (Saby API): статус, проверка связи, синхронизация,
 * реестр документов с жёсткой изоляцией TENANT, безопасная выдача вложений для InlineDocumentViewer,
 * ручная привязка контрагента/договора и отправка черновика документа в СБИС.
 */
import type { Prisma, PrismaClient } from "@prisma/client"
import { z } from "zod"
import { ApiError, badRequest, conflict, notFound } from "@/lib/api/errors"
import { pageResult, parsePagination } from "@/lib/api/pagination"
import { parseJson, parseQuery } from "@/lib/api/validation"
import { createWithAuth, type Actor, type AuthDeps } from "@/lib/api/with-auth"
import { audit, buildAuditRow } from "@/lib/audit/log"
import { fileResponseHeaders } from "@/lib/files/serve"
import { prisma } from "@/lib/prisma"
import { getClientAddress } from "@/lib/security/request-security"
import { SbisAuthError } from "./auth"
import { SbisApiError } from "./client"
import { readSbisPublicConfig, redactSbisSecrets } from "./config"
import { getSbisClient } from "./factory"
import { EdoStorageError, MAX_EDO_ATTACHMENT_BYTES, readEdoAttachmentBytes } from "./mapper"
import { sendSbisDraft, type SendSbisDraftFileInput } from "./send-draft"
import { EdoSyncConflictError, syncSbisDocuments } from "./sync"
import {
  EDO_DIRECTIONS,
  EDO_DOCUMENT_STATUSES,
  EDO_DOCUMENT_TYPES,
  EDO_PROVIDER_SBIS,
  EDO_SYNC_STATUS_LABELS,
  SBIS_MODE_LABELS,
  type EdoDocumentStatusValue,
  type EdoSyncStatusValue,
  type SbisClient,
} from "./types"

export const EDO_STAFF_ROLES = ["ADMIN", "CONTRACT_OFFICER"] as const
export const EDO_VIEW_ROLES = ["ADMIN", "CONTRACT_OFFICER", "TENANT"] as const

export type EdoRouteDeps = AuthDeps & {
  client?: PrismaClient
  getSbisClient?: () => SbisClient | null
  storageRootDir?: string
}

const idSchema = z.string().trim().min(1).max(64)
const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ожидается дата в формате ГГГГ-ММ-ДД.")

const listQuerySchema = z.object({
  direction: z.enum(EDO_DIRECTIONS).optional(),
  status: z.enum(EDO_DOCUMENT_STATUSES).optional(),
  docType: z.enum(EDO_DOCUMENT_TYPES).optional(),
  counterpartyId: idSchema.optional(),
  unlinked: z.enum(["true", "false"]).optional(),
  q: z.string().trim().max(200).optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  page: z.string().optional(),
  pageSize: z.string().optional(),
})

const syncBodySchema = z
  .object({
    mode: z.enum(["incremental", "period"]).optional(),
    fromDate: isoDateSchema.optional(),
    toDate: isoDateSchema.optional(),
  })
  .strict()

const linkBodySchema = z
  .object({
    counterpartyId: idSchema.nullable(),
    leaseContractId: idSchema.nullable().optional(),
  })
  .strict()

const sendDraftSchema = z.object({
  counterpartyId: idSchema.optional().nullable(),
  counterpartyInn: z.string().trim().max(12).optional().nullable(),
  counterpartyKpp: z.string().trim().max(9).optional().nullable(),
  counterpartyName: z.string().trim().max(300).optional().nullable(),
  leaseContractId: idSchema.optional().nullable(),
  chargeRunId: idSchema.optional().nullable(),
  docType: z.enum(EDO_DOCUMENT_TYPES),
  docNumber: z.string().trim().min(1, "Укажите номер документа.").max(100),
  docDate: isoDateSchema,
  totalAmount: z.string().trim().max(32).optional().nullable(),
  note: z.string().trim().max(2000).optional().nullable(),
})

function formatDay(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null
}

function formatMoney(value: Prisma.Decimal | null): string | null {
  return value === null ? null : value.toFixed(2)
}

function serializeAttachment(
  documentId: string,
  att: {
    id: string
    externalId: string
    fileName: string
    mimeType: string
    sizeBytes: number
    isPrintForm: boolean
    createdAt: Date
  },
) {
  const baseUrl = `/api/edo/documents/${encodeURIComponent(documentId)}/attachments/${encodeURIComponent(att.id)}`
  return {
    id: att.id,
    externalId: att.externalId,
    fileName: att.fileName,
    mimeType: att.mimeType,
    sizeBytes: att.sizeBytes,
    isPrintForm: att.isPrintForm,
    createdAt: att.createdAt.toISOString(),
    downloadUrl: baseUrl,
    inlineUrl: `${baseUrl}?inline=1`,
  }
}

type SerializableDoc = {
  id: string
  provider: string
  externalId: string
  direction: string
  docType: string
  rawDocType: string
  docNumber: string
  docDate: Date | null
  totalAmount: Prisma.Decimal | null
  currency: string
  status: string
  rawStatus: string
  counterpartyInn: string
  counterpartyKpp: string
  counterpartyName: string
  counterpartyId: string | null
  leaseContractId: string | null
  chargeRunId: string | null
  sbisUrl: string | null
  syncedAt: Date
  createdAt: Date
  updatedAt: Date
  counterparty?: { id: string; name: string; inn: string | null; kpp: string | null } | null
  leaseContract?: { id: string; number: string; date: Date; status?: string } | null
  chargeRun?: { id: string; period: string; building?: { name: string } } | null
  attachments?: Array<{
    id: string
    externalId: string
    fileName: string
    mimeType: string
    sizeBytes: number
    isPrintForm: boolean
    createdAt: Date
  }>
}

function serializeDocument(doc: SerializableDoc, actor: Actor) {
  const isTenant = actor.role === "TENANT"
  return {
    id: doc.id,
    provider: doc.provider,
    externalId: doc.externalId,
    direction: doc.direction,
    docType: doc.docType,
    rawDocType: doc.rawDocType,
    docNumber: doc.docNumber,
    docDate: formatDay(doc.docDate),
    totalAmount: formatMoney(doc.totalAmount),
    currency: doc.currency,
    status: doc.status,
    rawStatus: doc.rawStatus,
    counterpartyInn: doc.counterpartyInn,
    counterpartyKpp: doc.counterpartyKpp,
    counterpartyName: doc.counterpartyName,
    counterpartyId: doc.counterpartyId,
    leaseContractId: doc.leaseContractId,
    chargeRunId: isTenant ? null : doc.chargeRunId,
    sbisUrl: isTenant ? null : doc.sbisUrl,
    syncedAt: doc.syncedAt.toISOString(),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    counterparty: doc.counterparty ?? null,
    leaseContract: doc.leaseContract
      ? {
          id: doc.leaseContract.id,
          number: doc.leaseContract.number,
          date: formatDay(doc.leaseContract.date),
          status: doc.leaseContract.status,
        }
      : null,
    chargeRun: isTenant || !doc.chargeRun
      ? null
      : {
          id: doc.chargeRun.id,
          period: doc.chargeRun.period,
          buildingName: doc.chargeRun.building?.name ?? "",
        },
    attachments: (doc.attachments ?? []).map((att) => serializeAttachment(doc.id, att)),
  }
}

function safeHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).host
  } catch {
    return ""
  }
}

async function parseDraftRequest(request: Request): Promise<{
  payload: z.infer<typeof sendDraftSchema>
  file: SendSbisDraftFileInput | null
}> {
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase()
  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData()
    const str = (key: string) => {
      const value = form.get(key)
      return typeof value === "string" ? value : undefined
    }
    const raw = {
      counterpartyId: str("counterpartyId") || undefined,
      counterpartyInn: str("counterpartyInn") || undefined,
      counterpartyKpp: str("counterpartyKpp") || undefined,
      counterpartyName: str("counterpartyName") || undefined,
      leaseContractId: str("leaseContractId") || undefined,
      chargeRunId: str("chargeRunId") || undefined,
      docType: str("docType"),
      docNumber: str("docNumber"),
      docDate: str("docDate"),
      totalAmount: str("totalAmount") || undefined,
      note: str("note") || undefined,
    }
    const parsed = sendDraftSchema.safeParse(raw)
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? "Проверьте заполнение полей черновика.")
    }

    let file: SendSbisDraftFileInput | null = null
    const uploaded = form.get("file")
    if (uploaded instanceof File && uploaded.size > 0) {
      if (uploaded.size > MAX_EDO_ATTACHMENT_BYTES) {
        throw new ApiError(413, "FILE_TOO_LARGE", "Размер файла вложения превышает 25 МБ.")
      }
      const bytes = Buffer.from(await uploaded.arrayBuffer())
      file = {
        bytes,
        fileName: uploaded.name || "document.pdf",
        mimeType: uploaded.type || "application/octet-stream",
      }
    }
    return { payload: parsed.data, file }
  }

  const parsed = await parseJson(request, sendDraftSchema)
  return { payload: parsed, file: null }
}

export function createEdoRoutes(deps: EdoRouteDeps = {}) {
  const withAuth = createWithAuth(deps)
  const db = () => deps.client ?? prisma
  const env = () => deps.env ?? process.env
  const sbisClient = () => (deps.getSbisClient ? deps.getSbisClient() : getSbisClient(env()))
  const auditMeta = (request: Request) => ({
    ip: getClientAddress(request, env() as NodeJS.ProcessEnv),
    userAgent: request.headers.get("user-agent"),
  })

  const staffOptions = { roles: EDO_STAFF_ROLES, capability: "edoSbis" as const }
  const adminOptions = { roles: ["ADMIN"] as const, capability: "edoSbis" as const }
  const viewOptions = { roles: EDO_VIEW_ROLES, capability: "edoSbis" as const }

  return {
    status: withAuth(async () => {
      const pub = readSbisPublicConfig(env())
      const [syncState, total, inbound, outbound, unlinked, grouped] = await Promise.all([
        db().edoSyncState.findUnique({ where: { provider: EDO_PROVIDER_SBIS } }),
        db().edoDocument.count({ where: { provider: EDO_PROVIDER_SBIS } }),
        db().edoDocument.count({ where: { provider: EDO_PROVIDER_SBIS, direction: "INBOUND" } }),
        db().edoDocument.count({ where: { provider: EDO_PROVIDER_SBIS, direction: "OUTBOUND" } }),
        db().edoDocument.count({ where: { provider: EDO_PROVIDER_SBIS, counterpartyId: null } }),
        db().edoDocument.groupBy({
          by: ["status"],
          where: { provider: EDO_PROVIDER_SBIS },
          _count: { _all: true },
        }),
      ])

      const byStatus: Record<EdoDocumentStatusValue, number> = {
        DRAFT: 0,
        SENT: 0,
        DELIVERED: 0,
        SIGNED: 0,
        REJECTED: 0,
        CLARIFICATION: 0,
        CANCELLED: 0,
        ERROR: 0,
      }
      for (const row of grouped) {
        if (row.status in byStatus) {
          byStatus[row.status as EdoDocumentStatusValue] = row._count._all
        }
      }

      const lastStatus = (syncState?.lastStatus ?? "IDLE") as EdoSyncStatusValue
      return Response.json({
        config: {
          mode: pub.mode,
          modeLabel: SBIS_MODE_LABELS[pub.mode],
          apiHost: safeHost(pub.apiUrl),
          orgInn: pub.orgInn,
          orgKpp: pub.orgKpp,
          credentialsConfigured: pub.credentialsConfigured,
        },
        syncState: {
          lastStatus,
          lastStatusLabel: EDO_SYNC_STATUS_LABELS[lastStatus],
          lastSyncedAt: syncState?.lastSyncedAt ? syncState.lastSyncedAt.toISOString() : null,
          lastError: syncState?.lastError ?? null,
          lastEventId: syncState?.lastEventId ?? null,
          syncedCount: syncState?.syncedCount ?? total,
        },
        counts: {
          total,
          inbound,
          outbound,
          unlinked,
          byStatus,
        },
      })
    }, staffOptions),

    testConnection: withAuth(async () => {
      const pub = readSbisPublicConfig(env())
      const client = sbisClient()
      if (!client || pub.mode === "disabled") {
        return Response.json({
          ok: false,
          mode: "disabled",
          latencyMs: 0,
          message: "Интеграция СБИС выключена (SBIS_API_MODE=disabled). Включите тестовый режим (mock) или задайте ключи доступа (live).",
        })
      }
      const result = await client.testConnection()
      return Response.json(result)
    }, adminOptions),

    sync: withAuth(async ({ request, actor }) => {
      const client = sbisClient()
      if (!client) {
        throw badRequest("Интеграция СБИС выключена (SBIS_API_MODE=disabled). Задайте режим mock или live.")
      }

      let body: z.infer<typeof syncBodySchema> = {}
      const rawText = await request.text()
      if (rawText.trim().length > 0) {
        let json: unknown
        try {
          json = JSON.parse(rawText)
        } catch {
          throw badRequest("Некорректный формат JSON в теле запроса синхронизации.")
        }
        const parsed = syncBodySchema.safeParse(json)
        if (!parsed.success) {
          throw badRequest(parsed.error.issues[0]?.message ?? "Проверьте параметры синхронизации.")
        }
        body = parsed.data
      }

      try {
        const result = await syncSbisDocuments(db(), client, {
          mode: body.mode,
          fromDate: body.fromDate,
          toDate: body.toDate,
          storageRootDir: deps.storageRootDir,
          env: env(),
        })

        await db()
          .auditLog.create({
            data: buildAuditRow({
              actorId: actor.id,
              action: "edo.sync.run",
              entity: "EdoDocument",
              entityId: EDO_PROVIDER_SBIS,
              after: {
                mode: result.mode,
                fetchedCount: result.fetchedCount,
                createdCount: result.createdCount,
                updatedCount: result.updatedCount,
                attachmentsSaved: result.attachmentsSaved,
              },
              meta: auditMeta(request),
            }),
          })
          .catch(() => undefined)

        return Response.json({ ok: true, result })
      } catch (error) {
        if (error instanceof EdoSyncConflictError) {
          throw conflict(error.message)
        }
        const safeMessage =
          error instanceof SbisApiError || error instanceof SbisAuthError
            ? redactSbisSecrets(error.message, { env: env() })
            : "Не удалось выполнить синхронизацию с СБИС."
        throw new ApiError(502, "SBIS_SYNC_FAILED", safeMessage)
      }
    }, staffOptions),

    listDocuments: withAuth(async ({ request, actor }) => {
      const query = parseQuery(request, listQuerySchema)
      const page = parsePagination(request)
      const isTenant = actor.role === "TENANT"

      const and: Prisma.EdoDocumentWhereInput[] = [{ provider: EDO_PROVIDER_SBIS }]

      // Жёсткая изоляция арендатора: TENANT видит строго документы своего контрагента.
      if (isTenant) {
        and.push({ counterparty: { portalUserId: actor.id } })
      } else {
        if (query.counterpartyId) and.push({ counterpartyId: query.counterpartyId })
        if (query.unlinked === "true") and.push({ counterpartyId: null })
      }

      if (query.direction) and.push({ direction: query.direction })
      if (query.status) and.push({ status: query.status })
      if (query.docType) and.push({ docType: query.docType })
      if (query.from) and.push({ docDate: { gte: new Date(`${query.from}T00:00:00.000Z`) } })
      if (query.to) and.push({ docDate: { lte: new Date(`${query.to}T00:00:00.000Z`) } })
      if (query.q) {
        and.push({
          OR: [
            { docNumber: { contains: query.q, mode: "insensitive" } },
            { counterpartyInn: { contains: query.q } },
            { counterpartyName: { contains: query.q, mode: "insensitive" } },
            { rawDocType: { contains: query.q, mode: "insensitive" } },
          ],
        })
      }

      const where: Prisma.EdoDocumentWhereInput = { AND: and }
      const [rows, total] = await Promise.all([
        db().edoDocument.findMany({
          where,
          orderBy: [{ docDate: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
          skip: page.skip,
          take: page.take,
          include: {
            counterparty: { select: { id: true, name: true, inn: true, kpp: true } },
            leaseContract: { select: { id: true, number: true, date: true, status: true } },
            chargeRun: isTenant ? false : { select: { id: true, period: true, building: { select: { name: true } } } },
            attachments: {
              orderBy: [{ isPrintForm: "desc" }, { createdAt: "asc" }],
              select: {
                id: true,
                externalId: true,
                fileName: true,
                mimeType: true,
                sizeBytes: true,
                isPrintForm: true,
                createdAt: true,
              },
            },
          },
        }),
        db().edoDocument.count({ where }),
      ])

      return Response.json(
        pageResult(
          rows.map((row) => serializeDocument(row, actor)),
          total,
          page,
        ),
      )
    }, viewOptions),

    getDocument: withAuth<{ id: string }>(async ({ actor, params }) => {
      const isTenant = actor.role === "TENANT"
      const doc = await db().edoDocument.findUnique({
        where: { id: params.id },
        include: {
          counterparty: { select: { id: true, name: true, inn: true, kpp: true, portalUserId: true } },
          leaseContract: { select: { id: true, number: true, date: true, status: true } },
          chargeRun: isTenant ? false : { select: { id: true, period: true, building: { select: { name: true } } } },
          attachments: {
            orderBy: [{ isPrintForm: "desc" }, { createdAt: "asc" }],
            select: {
              id: true,
              externalId: true,
              fileName: true,
              mimeType: true,
              sizeBytes: true,
              isPrintForm: true,
              createdAt: true,
            },
          },
        },
      })

      if (!doc) throw notFound("Документ ЭДО не найден.")
      if (isTenant && doc.counterparty?.portalUserId !== actor.id) {
        // Чужой документ: строго 404, не подтверждаем существование ID.
        throw notFound("Документ ЭДО не найден.")
      }

      const safeCounterparty = doc.counterparty
        ? { id: doc.counterparty.id, name: doc.counterparty.name, inn: doc.counterparty.inn, kpp: doc.counterparty.kpp }
        : null
      return Response.json({
        document: serializeDocument({ ...doc, counterparty: safeCounterparty }, actor),
      })
    }, viewOptions),

    downloadAttachment: withAuth<{ id: string; attachmentId: string }>(async ({ request, actor, params }) => {
      const isTenant = actor.role === "TENANT"
      const att = await db().edoAttachment.findFirst({
        where: { id: params.attachmentId, documentId: params.id },
        include: {
          document: {
            select: {
              id: true,
              counterparty: { select: { portalUserId: true } },
            },
          },
        },
      })

      if (!att) throw notFound("Вложение ЭДО не найдено.")
      if (isTenant && att.document.counterparty?.portalUserId !== actor.id) {
        throw notFound("Вложение ЭДО не найдено.")
      }

      let bytes: Buffer | null
      try {
        bytes = await readEdoAttachmentBytes(att.storageKey, deps.storageRootDir)
      } catch (error) {
        if (error instanceof EdoStorageError) {
          throw notFound("Файл вложения недоступен.")
        }
        throw error
      }
      if (!bytes) throw notFound("Файл вложения не найден на сервере.")

      const inline = new URL(request.url).searchParams.get("inline") === "1"
      await db()
        .auditLog.create({
          data: buildAuditRow({
            actorId: actor.id,
            action: "edo.attachment.download",
            entity: "EdoDocument",
            entityId: att.documentId,
            after: { attachmentId: att.id, fileName: att.fileName, inline },
            meta: auditMeta(request),
          }),
        })
        .catch(() => undefined)

      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: fileResponseHeaders(
          {
            mime: att.mimeType || "application/octet-stream",
            size: bytes.byteLength,
            originalName: att.fileName,
          },
          inline ? "inline" : "attachment",
        ),
      })
    }, viewOptions),

    linkDocument: withAuth<{ id: string }>(async ({ request, actor, params }) => {
      const body = await parseJson(request, linkBodySchema)
      const existing = await db().edoDocument.findUnique({
        where: { id: params.id },
        select: { id: true, counterpartyId: true, leaseContractId: true },
      })
      if (!existing) throw notFound("Документ ЭДО не найден.")

      let nextCounterpartyId: string | null = body.counterpartyId
      let nextLeaseContractId: string | null =
        body.leaseContractId === undefined ? existing.leaseContractId : body.leaseContractId

      if (nextCounterpartyId === null) {
        nextLeaseContractId = null
      } else {
        const cp = await db().counterparty.findUnique({
          where: { id: nextCounterpartyId },
          select: { id: true },
        })
        if (!cp) throw notFound("Контрагент не найден.")
        nextCounterpartyId = cp.id
      }

      if (nextLeaseContractId !== null) {
        const contract = await db().leaseContract.findUnique({
          where: { id: nextLeaseContractId },
          select: { id: true, counterpartyId: true },
        })
        if (!contract) throw notFound("Договор аренды не найден.")
        if (nextCounterpartyId && contract.counterpartyId !== nextCounterpartyId) {
          if (body.leaseContractId === undefined) {
            nextLeaseContractId = null
          } else {
            throw badRequest("Выбранный договор аренды относится к другому контрагенту.")
          }
        }
      }

      const updated = await db().$transaction(async (tx) => {
        const saved = await tx.edoDocument.update({
          where: { id: existing.id },
          data: {
            counterpartyId: nextCounterpartyId,
            leaseContractId: nextLeaseContractId,
          },
          include: {
            counterparty: { select: { id: true, name: true, inn: true, kpp: true } },
            leaseContract: { select: { id: true, number: true, date: true, status: true } },
            chargeRun: { select: { id: true, period: true, building: { select: { name: true } } } },
            attachments: {
              orderBy: [{ isPrintForm: "desc" }, { createdAt: "asc" }],
              select: {
                id: true,
                externalId: true,
                fileName: true,
                mimeType: true,
                sizeBytes: true,
                isPrintForm: true,
                createdAt: true,
              },
            },
          },
        })

        await audit(
          {
            actorId: actor.id,
            action: "edo.document.link",
            entity: "EdoDocument",
            entityId: saved.id,
            before: {
              counterpartyId: existing.counterpartyId,
              leaseContractId: existing.leaseContractId,
            },
            after: {
              counterpartyId: saved.counterpartyId,
              leaseContractId: saved.leaseContractId,
            },
            meta: auditMeta(request),
          },
          tx,
        )

        return saved
      })

      return Response.json({ document: serializeDocument(updated, actor) })
    }, staffOptions),

    sendDraft: withAuth(async ({ request, actor }) => {
      const client = sbisClient()
      if (!client) {
        throw badRequest("Интеграция СБИС выключена (SBIS_API_MODE=disabled). Задайте режим mock или live.")
      }
      const { payload, file } = await parseDraftRequest(request)
      const created = await sendSbisDraft(
        db(),
        client,
        actor,
        {
          ...payload,
          file,
        },
        {
          storageRootDir: deps.storageRootDir,
          auditMeta: auditMeta(request),
        },
      )
      return Response.json({ document: serializeDocument(created, actor) }, { status: 201 })
    }, staffOptions),
  }
}

export const edoRoutes = createEdoRoutes()
