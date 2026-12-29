import type { PrismaClient } from "@prisma/client"
import { detectMime, MIME } from "@/lib/files/signature"
import { logger, type Logger } from "@/lib/logger"
import { SbisApiError } from "./client"
import { redactSbisSecrets } from "./config"
import {
  mapSbisDocument,
  matchCounterpartyByInnKpp,
  saveEdoAttachmentBytes,
} from "./mapper"
import {
  EDO_DOC_TYPE_LABELS,
  EDO_PROVIDER_SBIS,
  type SbisClient,
  type SbisDocument,
} from "./types"

const STALE_RUNNING_MS = 10 * 60 * 1000 // 10 минут: защита от зависшей блокировки в БД
const DEFAULT_LIVE_PERIOD_DOC_TYPES = [
  "ДокОтгрИсх",
  "ДокОтгрВх",
  "ДоговорИсх",
  "ДоговорВх",
  "СчетИсх",
  "СчетВх",
] as const

export class EdoSyncConflictError extends Error {
  constructor(message = "Синхронизация ЭДО уже выполняется.") {
    super(message)
    this.name = "EdoSyncConflictError"
  }
}

export type SyncSbisOptions = {
  mode?: "incremental" | "period"
  fromDate?: string // ДД.ММ.ГГГГ или ГГГГ-ММ-ДД
  toDate?: string // ДД.ММ.ГГГГ или ГГГГ-ММ-ДД
  docTypes?: string[]
  pageSize?: number
  maxPages?: number
  storageRootDir?: string
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>
  now?: () => Date
  logger?: Pick<Logger, "info" | "warn" | "error">
}

export type SyncSbisResult = {
  provider: typeof EDO_PROVIDER_SBIS
  mode: "incremental" | "period"
  fetchedCount: number
  createdCount: number
  updatedCount: number
  attachmentsSaved: number
  totalDocuments: number
  lastEventId: string | null
  syncedAt: string
}

function toSbisDate(value: string): string {
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim())
  if (iso) return `${iso[3]}.${iso[2]}.${iso[1]}`
  return value.trim()
}

function extractLastEventId(docs: SbisDocument[]): string | null {
  let last: string | null = null
  for (const doc of docs) {
    if (!doc.Событие?.length) continue
    for (const evt of doc.Событие) {
      if (evt.Идентификатор?.trim()) {
        last = evt.Идентификатор.trim()
      }
    }
  }
  return last
}

type AttachmentCandidate = {
  externalId: string
  url: string
  fileName: string
  isPrintForm: boolean
}

function collectAttachmentCandidates(doc: SbisDocument, fallbackPrefix: string): AttachmentCandidate[] {
  const candidates: AttachmentCandidate[] = []
  const seenIds = new Set<string>()
  const seenUrls = new Set<string>()

  const pushCandidate = (item: AttachmentCandidate) => {
    if (!item.url || seenIds.has(item.externalId) || seenUrls.has(item.url)) return
    seenIds.add(item.externalId)
    seenUrls.add(item.url)
    candidates.push(item)
  }

  for (const [index, att] of (doc.Вложение ?? []).entries()) {
    if ((att.Удален ?? "").trim().toLowerCase() === "да") continue
    const baseId = att.Идентификатор?.trim() || `att-${index + 1}`
    const declaredName = att.Файл?.Имя?.trim() || att.Название?.trim() || `${fallbackPrefix}-${index + 1}`
    const isPrintType = /печатн/i.test(att.Тип ?? "") || /печатн/i.test(att.Название ?? "")

    if (att.СсылкаНаPDF?.trim()) {
      const pdfName = declaredName.toLowerCase().endsWith(".pdf") ? declaredName : `${declaredName}.pdf`
      pushCandidate({
        externalId: isPrintType ? baseId : `${baseId}:pdf`,
        url: att.СсылкаНаPDF.trim(),
        fileName: pdfName,
        isPrintForm: true,
      })
    }
    if (att.Файл?.Ссылка?.trim()) {
      pushCandidate({
        externalId: baseId,
        url: att.Файл.Ссылка.trim(),
        fileName: declaredName,
        isPrintForm: isPrintType || att.Файл.Ссылка.trim() === doc.СсылкаНаPDF?.trim(),
      })
    }
  }

  if (doc.СсылкаНаPDF?.trim()) {
    pushCandidate({
      externalId: "print-form-pdf",
      url: doc.СсылкаНаPDF.trim(),
      fileName: `${fallbackPrefix}.pdf`,
      isPrintForm: true,
    })
  }

  return candidates
}

/**
 * Идемпотентная синхронизация документов ЭДО из СБИС (Saby API):
 * - защита от параллельного запуска (in-process lock + статус RUNNING в EdoSyncState);
 * - инкрементальный забор по курсору `ИдентификаторСобытия` (`СБИС.СписокИзменений`)
 *   или первичный забор за период (`СБИС.СписокДокументов`);
 * - автоматическая привязка контрагента по ИНН/КПП без перезаписи ручной привязки;
 * - локальная догрузка печатных PDF-форм и вложений в `UPLOAD_DIR/edo/` без дублей.
 */
export async function syncSbisDocuments(
  db: PrismaClient,
  client: SbisClient,
  options: SyncSbisOptions = {},
): Promise<SyncSbisResult> {
  const provider = EDO_PROVIDER_SBIS
  const nowFn = options.now ?? (() => new Date())
  const now = nowFn()
  const log = options.logger ?? logger
  const staleCutoff = new Date(now.getTime() - STALE_RUNNING_MS)

  await db.edoSyncState.createMany({
    data: [{ provider, lastStatus: "IDLE" }],
    skipDuplicates: true,
  })

  const claimed = await db.edoSyncState.updateMany({
    where: {
      provider,
      OR: [
        { lastStatus: { not: "RUNNING" } },
        { updatedAt: { lt: staleCutoff } },
      ],
    },
    data: {
      lastStatus: "RUNNING",
      lastError: null,
      updatedAt: now,
    },
  })

  if (claimed.count === 0) {
    throw new EdoSyncConflictError()
  }

  const existingState = await db.edoSyncState.findUnique({ where: { provider } })

  try {
    const pageSize = Math.min(Math.max(options.pageSize ?? 50, 1), 200)
    const maxPages = Math.min(Math.max(options.maxPages ?? 20, 1), 100)
    const usePeriodMode =
      options.mode === "period" ||
      (!existingState?.lastEventId && Boolean(options.fromDate && options.toDate))

    const fetchedMap = new Map<string, SbisDocument>()
    let nextEventId = existingState?.lastEventId ?? null

    if (usePeriodMode && options.fromDate && options.toDate) {
      const fromDate = toSbisDate(options.fromDate)
      const toDate = toSbisDate(options.toDate)
      const docTypes: Array<string | undefined> =
        options.docTypes && options.docTypes.length > 0
          ? options.docTypes
          : client.mode === "live"
            ? [...DEFAULT_LIVE_PERIOD_DOC_TYPES]
            : [undefined]

      for (const docType of docTypes) {
        for (let page = 0; page < maxPages; page += 1) {
          const batch = await client.listDocuments({ fromDate, toDate, docType, page, pageSize })
          for (const doc of batch.Документ) {
            fetchedMap.set(doc.Идентификатор, doc)
          }
          const batchEvent = extractLastEventId(batch.Документ)
          if (batchEvent) nextEventId = batchEvent
          if (!batch.Навигация?.ЕстьЕще || batch.Документ.length === 0) break
        }
      }
    } else {
      let cursorEventId = existingState?.lastEventId ?? null
      let cursorDocumentId: string | null = null
      for (let page = 0; page < maxPages; page += 1) {
        const batch = await client.listChanges({
          lastEventId: cursorEventId,
          lastDocumentId: cursorDocumentId,
          pageSize,
        })
        if (batch.Документ.length === 0) break
        for (const doc of batch.Документ) {
          fetchedMap.set(doc.Идентификатор, doc)
        }
        const batchEvent = extractLastEventId(batch.Документ)
        if (batchEvent && batchEvent !== cursorEventId) {
          cursorEventId = batchEvent
          nextEventId = batchEvent
          cursorDocumentId = batch.Документ[batch.Документ.length - 1]?.Идентификатор ?? null
        } else {
          break
        }
        if (!batch.Навигация?.ЕстьЕще) break
      }
    }

    let createdCount = 0
    let updatedCount = 0
    let attachmentsSaved = 0
    const syncItemErrors: string[] = []

    for (const summaryDoc of fetchedMap.values()) {
      let fullDoc = summaryDoc
      if ((!fullDoc.Вложение || fullDoc.Вложение.length === 0) && !fullDoc.СсылкаНаPDF) {
        try {
          fullDoc = await client.readDocument(summaryDoc.Идентификатор)
        } catch (error) {
          const rawMsg = error instanceof Error ? error.message : String(error)
          const safeMsg = redactSbisSecrets(rawMsg, { env: options.env })
          syncItemErrors.push(`Документ ${summaryDoc.Идентификатор}: ${safeMsg}`)
          log.error("edo.sbis.readDocumentFailed", {
            provider,
            externalId: summaryDoc.Идентификатор,
            error: safeMsg,
          })
        }
      }

      const mapped = mapSbisDocument(fullDoc)
      const existing = await db.edoDocument.findUnique({
        where: { provider_externalId: { provider, externalId: mapped.externalId } },
        select: { id: true, counterpartyId: true, leaseContractId: true },
      })

      const matchedCounterpartyId =
        existing?.counterpartyId ??
        (await matchCounterpartyByInnKpp(db, mapped.counterpartyInn, mapped.counterpartyKpp))

      const syncedAt = nowFn()
      const savedDoc = existing
        ? await db.edoDocument.update({
            where: { id: existing.id },
            data: {
              direction: mapped.direction,
              docType: mapped.docType,
              rawDocType: mapped.rawDocType,
              docNumber: mapped.docNumber,
              docDate: mapped.docDate,
              totalAmount: mapped.totalAmount,
              currency: mapped.currency,
              status: mapped.status,
              rawStatus: mapped.rawStatus,
              counterpartyInn: mapped.counterpartyInn,
              counterpartyKpp: mapped.counterpartyKpp,
              counterpartyName: mapped.counterpartyName,
              counterpartyId: matchedCounterpartyId,
              sbisUrl: mapped.sbisUrl,
              metadata: mapped.metadata,
              syncedAt,
            },
            select: { id: true },
          })
        : await db.edoDocument.create({
            data: {
              provider,
              externalId: mapped.externalId,
              direction: mapped.direction,
              docType: mapped.docType,
              rawDocType: mapped.rawDocType,
              docNumber: mapped.docNumber,
              docDate: mapped.docDate,
              totalAmount: mapped.totalAmount,
              currency: mapped.currency,
              status: mapped.status,
              rawStatus: mapped.rawStatus,
              counterpartyInn: mapped.counterpartyInn,
              counterpartyKpp: mapped.counterpartyKpp,
              counterpartyName: mapped.counterpartyName,
              counterpartyId: matchedCounterpartyId,
              sbisUrl: mapped.sbisUrl,
              metadata: mapped.metadata,
              syncedAt,
            },
            select: { id: true },
          })

      if (existing) updatedCount += 1
      else createdCount += 1

      const fallbackPrefix = `${EDO_DOC_TYPE_LABELS[mapped.docType] ?? "Документ"}-${mapped.docNumber || mapped.externalId}`
      const candidates = collectAttachmentCandidates(fullDoc, fallbackPrefix)
      if (candidates.length > 0) {
        const storedAttachments = await db.edoAttachment.findMany({
          where: { documentId: savedDoc.id },
          select: { externalId: true },
        })
        const storedExternalIds = new Set(storedAttachments.map((item) => item.externalId))

        for (const candidate of candidates) {
          if (storedExternalIds.has(candidate.externalId)) continue
          try {
            const downloaded = await client.downloadFile(candidate.url)
            if (candidate.isPrintForm && detectMime(downloaded.bytes) !== MIME.pdf) {
              throw new SbisApiError("Печатная форма СБИС не прошла проверку сигнатуры PDF.", {
                code: "INVALID_PDF_SIGNATURE",
                retryable: true,
              })
            }
            const effectiveMime = candidate.isPrintForm
              ? MIME.pdf
              : downloaded.mimeType || "application/octet-stream"
            const stored = await saveEdoAttachmentBytes({
              bytes: downloaded.bytes,
              fileName: downloaded.fileName || candidate.fileName,
              mimeType: effectiveMime,
              rootDir: options.storageRootDir,
              now: syncedAt,
            })
            await db.edoAttachment.create({
              data: {
                documentId: savedDoc.id,
                externalId: candidate.externalId,
                fileName: stored.fileName,
                mimeType: effectiveMime,
                sizeBytes: stored.sizeBytes,
                isPrintForm: candidate.isPrintForm,
                storageKey: stored.storageKey,
                sha256: stored.sha256,
              },
            })
            storedExternalIds.add(candidate.externalId)
            attachmentsSaved += 1
          } catch (error) {
            const rawMsg = error instanceof Error ? error.message : String(error)
            const safeMsg = redactSbisSecrets(rawMsg, { env: options.env })
            syncItemErrors.push(`Вложение ${mapped.externalId}/${candidate.externalId}: ${safeMsg}`)
            log.error("edo.sbis.attachmentFailed", {
              provider,
              documentExternalId: mapped.externalId,
              attachmentExternalId: candidate.externalId,
              isPrintForm: candidate.isPrintForm,
              error: safeMsg,
            })
          }
        }
      }
    }

    const totalDocuments = await db.edoDocument.count({ where: { provider } })
    const finishedAt = nowFn()
    const hasPartialErrors = syncItemErrors.length > 0
    const effectiveLastEventId = hasPartialErrors
      ? (existingState?.lastEventId ?? null)
      : nextEventId
    const partialErrorSummary = hasPartialErrors
      ? redactSbisSecrets(syncItemErrors.join("; "), { env: options.env })
      : null

    await db.edoSyncState.upsert({
      where: { provider },
      create: {
        provider,
        lastEventId: effectiveLastEventId,
        lastSyncedAt: finishedAt,
        lastStatus: hasPartialErrors ? "ERROR" : "OK",
        lastError: partialErrorSummary,
        syncedCount: totalDocuments,
      },
      update: {
        lastEventId: effectiveLastEventId,
        lastSyncedAt: finishedAt,
        lastStatus: hasPartialErrors ? "ERROR" : "OK",
        lastError: partialErrorSummary,
        syncedCount: totalDocuments,
      },
    })

    return {
      provider,
      mode: usePeriodMode ? "period" : "incremental",
      fetchedCount: fetchedMap.size,
      createdCount,
      updatedCount,
      attachmentsSaved,
      totalDocuments,
      lastEventId: effectiveLastEventId,
      syncedAt: finishedAt.toISOString(),
    }
  } catch (error) {
    if (error instanceof EdoSyncConflictError) throw error
    const rawMsg = error instanceof Error ? error.message : "Неизвестная ошибка синхронизации СБИС."
    const safeError = redactSbisSecrets(rawMsg, { env: options.env })
    await db.edoSyncState
      .upsert({
        where: { provider },
        create: {
          provider,
          lastStatus: "ERROR",
          lastError: safeError,
          syncedCount: existingState?.syncedCount ?? 0,
        },
        update: {
          lastStatus: "ERROR",
          lastError: safeError,
        },
      })
      .catch(() => undefined)
    throw error
  }
}
