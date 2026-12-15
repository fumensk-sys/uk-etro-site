import type { PrismaClient } from "@prisma/client"
import { ApiError, badRequest, notFound } from "@/lib/api/errors"
import type { Actor } from "@/lib/api/with-auth"
import { audit } from "@/lib/audit/log"
import {
  mapSbisDocument,
  MAX_EDO_ATTACHMENT_BYTES,
  parseSbisAmount,
  parseSbisDate,
  saveEdoAttachmentBytes,
} from "./mapper"
import { createMockSbisPdf } from "./mock-pdf"
import {
  EDO_DOC_TYPE_LABELS,
  EDO_PROVIDER_SBIS,
  type EdoDocumentTypeValue,
  type SbisClient,
} from "./types"

export type SendSbisDraftFileInput = {
  bytes: Buffer
  fileName: string
  mimeType: string
}

export type SendSbisDraftInput = {
  counterpartyId?: string | null
  counterpartyInn?: string | null
  counterpartyKpp?: string | null
  counterpartyName?: string | null
  leaseContractId?: string | null
  chargeRunId?: string | null
  docType: EdoDocumentTypeValue
  docNumber: string
  docDate: string // ГГГГ-ММ-ДД
  totalAmount?: string | null // Десятичная строка с точкой, без float
  note?: string | null
  file?: SendSbisDraftFileInput | null
}

export type SendSbisDraftOptions = {
  storageRootDir?: string
  auditMeta?: { ip?: string | null; userAgent?: string | null }
  now?: () => Date
}

function formatIsoToRu(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso
}

/**
 * Создание и отправка черновика документа в СБИС (`СБИС.ЗаписатьДокумент`)
 * для последующего подписания КЭП бухгалтером в Saby.
 * Сохраняет запись в `EdoDocument`, локальный файл в `UPLOAD_DIR/edo/` и запись в `AuditLog`.
 */
export async function sendSbisDraft(
  db: PrismaClient,
  client: SbisClient,
  actor: Actor,
  input: SendSbisDraftInput,
  options: SendSbisDraftOptions = {},
) {
  const docNumber = input.docNumber.trim()
  if (!docNumber) throw badRequest("Укажите номер документа.")

  const parsedDate = parseSbisDate(input.docDate)
  if (!parsedDate) throw badRequest("Укажите корректную дату документа (ГГГГ-ММ-ДД).")

  let counterpartyId: string | null = input.counterpartyId?.trim() || null
  let counterpartyInn = (input.counterpartyInn ?? "").replace(/\D+/g, "")
  let counterpartyKpp = (input.counterpartyKpp ?? "").replace(/\D+/g, "")
  let counterpartyName = (input.counterpartyName ?? "").trim()

  if (counterpartyId) {
    const cp = await db.counterparty.findUnique({
      where: { id: counterpartyId },
      select: { id: true, name: true, inn: true, kpp: true },
    })
    if (!cp) throw notFound("Контрагент не найден.")
    counterpartyId = cp.id
    counterpartyInn = (cp.inn ?? counterpartyInn).replace(/\D+/g, "")
    counterpartyKpp = (cp.kpp ?? counterpartyKpp).replace(/\D+/g, "")
    counterpartyName = cp.name
  }

  if (!/^\d{10}(\d{2})?$/.test(counterpartyInn)) {
    throw badRequest("У контрагента должен быть заполнен корректный ИНН (10 или 12 цифр).")
  }
  if (counterpartyKpp && !/^\d{9}$/.test(counterpartyKpp)) {
    throw badRequest("КПП должен содержать 9 цифр.")
  }
  if (!counterpartyName) {
    throw badRequest("Укажите наименование контрагента.")
  }

  let leaseContractId: string | null = input.leaseContractId?.trim() || null
  if (leaseContractId) {
    const contract = await db.leaseContract.findUnique({
      where: { id: leaseContractId },
      select: { id: true, counterpartyId: true },
    })
    if (!contract) throw notFound("Договор аренды не найден.")
    if (counterpartyId && contract.counterpartyId !== counterpartyId) {
      throw badRequest("Выбранный договор аренды принадлежит другому контрагенту.")
    }
    if (!counterpartyId) counterpartyId = contract.counterpartyId
  }

  let chargeRunId: string | null = input.chargeRunId?.trim() || null
  let chargeRunNote = ""
  let resolvedAmount = input.totalAmount !== undefined && input.totalAmount !== null && input.totalAmount.trim() !== ""
    ? parseSbisAmount(input.totalAmount)
    : null
  if (input.totalAmount && input.totalAmount.trim() !== "" && !resolvedAmount) {
    throw badRequest("Некорректная сумма документа. Используйте число формата 12500.00.")
  }

  if (chargeRunId) {
    const run = await db.chargeRun.findUnique({
      where: { id: chargeRunId },
      select: {
        id: true,
        period: true,
        totalAmount: true,
        building: { select: { name: true } },
      },
    })
    if (!run) throw notFound("Расчёт начислений не найден.")
    chargeRunId = run.id
    chargeRunNote = `Начисления по объекту ${run.building.name} за период ${run.period}`
    if (!resolvedAmount) {
      resolvedAmount = run.totalAmount
    }
  }

  const note = [input.note?.trim(), chargeRunNote].filter(Boolean).join(" · ") || null
  const amountString = resolvedAmount ? resolvedAmount.toFixed(2) : null

  const attachmentsToSend: SendSbisDraftFileInput[] = []
  if (input.file) {
    if (input.file.bytes.byteLength === 0) {
      throw badRequest("Прикреплённый файл пуст.")
    }
    if (input.file.bytes.byteLength > MAX_EDO_ATTACHMENT_BYTES) {
      throw new ApiError(413, "FILE_TOO_LARGE", "Размер файла вложения превышает 25 МБ.")
    }
    attachmentsToSend.push(input.file)
  } else {
    const typeLabel = EDO_DOC_TYPE_LABELS[input.docType] ?? "Документ"
    const generatedPdf = createMockSbisPdf({
      title: typeLabel,
      docNumber,
      docDate: formatIsoToRu(input.docDate),
      directionLabel: "ИСХОДЯЩИЙ",
      statusLabel: "ЧЕРНОВИК (КЭП В СБИС)",
      counterpartyName,
      counterpartyInn,
      counterpartyKpp: counterpartyKpp || null,
      totalAmount: amountString,
      note,
      signed: false,
    })
    attachmentsToSend.push({
      bytes: generatedPdf,
      fileName: `${typeLabel}-${docNumber}.pdf`,
      mimeType: "application/pdf",
    })
  }

  const sbisDoc = await client.writeDocument({
    docType: input.docType,
    docNumber,
    docDate: input.docDate,
    totalAmount: amountString,
    note,
    counterpartyInn,
    counterpartyKpp: counterpartyKpp || null,
    counterpartyName,
    attachments: attachmentsToSend.map((att) => ({
      fileName: att.fileName,
      mimeType: att.mimeType,
      contentBase64: att.bytes.toString("base64"),
    })),
  })

  const mapped = mapSbisDocument(sbisDoc)
  const now = (options.now ?? (() => new Date()))()

  const storedFiles = await Promise.all(
    attachmentsToSend.map(async (att, index) => {
      const saved = await saveEdoAttachmentBytes({
        bytes: att.bytes,
        fileName: att.fileName,
        mimeType: att.mimeType,
        rootDir: options.storageRootDir,
        now,
      })
      return {
        externalId: sbisDoc.Вложение?.[index]?.Идентификатор?.trim() || `draft-att-${index + 1}`,
        fileName: saved.fileName,
        mimeType: att.mimeType || "application/pdf",
        sizeBytes: saved.sizeBytes,
        isPrintForm: (att.mimeType || "").toLowerCase() === "application/pdf",
        storageKey: saved.storageKey,
        sha256: saved.sha256,
      }
    }),
  )

  const document = await db.$transaction(async (tx) => {
    const existingByExternal = await tx.edoDocument.findUnique({
      where: { provider_externalId: { provider: EDO_PROVIDER_SBIS, externalId: mapped.externalId } },
      select: { id: true },
    })

    const created = existingByExternal
      ? await tx.edoDocument.update({
          where: { id: existingByExternal.id },
          data: {
            direction: "OUTBOUND",
            docType: input.docType,
            rawDocType: mapped.rawDocType || EDO_DOC_TYPE_LABELS[input.docType],
            docNumber,
            docDate: parsedDate,
            totalAmount: resolvedAmount,
            currency: "RUB",
            status: mapped.status === "DRAFT" ? "DRAFT" : mapped.status,
            rawStatus: mapped.rawStatus || "Код 0: Документ редактируется",
            counterpartyInn,
            counterpartyKpp,
            counterpartyName,
            counterpartyId,
            leaseContractId,
            chargeRunId,
            sbisUrl: mapped.sbisUrl,
            metadata: {
              note,
              createdByPortalUserId: actor.id,
              awaitingKepInSaby: true,
            },
            syncedAt: now,
          },
          include: {
            attachments: true,
            counterparty: { select: { id: true, name: true, inn: true, kpp: true } },
            leaseContract: { select: { id: true, number: true, date: true } },
          },
        })
      : await tx.edoDocument.create({
          data: {
            provider: EDO_PROVIDER_SBIS,
            externalId: mapped.externalId,
            direction: "OUTBOUND",
            docType: input.docType,
            rawDocType: mapped.rawDocType || EDO_DOC_TYPE_LABELS[input.docType],
            docNumber,
            docDate: parsedDate,
            totalAmount: resolvedAmount,
            currency: "RUB",
            status: mapped.status === "DRAFT" ? "DRAFT" : mapped.status,
            rawStatus: mapped.rawStatus || "Код 0: Документ редактируется",
            counterpartyInn,
            counterpartyKpp,
            counterpartyName,
            counterpartyId,
            leaseContractId,
            chargeRunId,
            sbisUrl: mapped.sbisUrl,
            metadata: {
              note,
              createdByPortalUserId: actor.id,
              awaitingKepInSaby: true,
            },
            syncedAt: now,
            attachments: {
              create: storedFiles,
            },
          },
          include: {
            attachments: true,
            counterparty: { select: { id: true, name: true, inn: true, kpp: true } },
            leaseContract: { select: { id: true, number: true, date: true } },
          },
        })

    await audit(
      {
        actorId: actor.id,
        action: "edo.draft.send",
        entity: "EdoDocument",
        entityId: created.id,
        after: {
          provider: EDO_PROVIDER_SBIS,
          externalId: created.externalId,
          docType: created.docType,
          docNumber: created.docNumber,
          totalAmount: created.totalAmount ? created.totalAmount.toFixed(2) : null,
          counterpartyId: created.counterpartyId,
          leaseContractId: created.leaseContractId,
          chargeRunId: created.chargeRunId,
          status: created.status,
        },
        meta: options.auditMeta,
      },
      tx,
    )

    return created
  })

  return document
}
